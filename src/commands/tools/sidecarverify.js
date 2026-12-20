/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { setProcessing } from '../../lib/media-helpers.js';
import { sidecarSourceOf, verifySidecarRanges } from '../../lib/media-integrity.js';

function sourceOf(m, runtime) {
    let source = sidecarSourceOf(m.quoted?.message)
        ?? sidecarSourceOf(m.message?.message);
    const quotedHasSidecar = source?.body?.streamingSidecar || source?.body?.scansSidecar;
    if (!quotedHasSidecar && m.quoted?.key?.id && runtime?.store?.getMessage) {
        const stored = runtime.store.getMessage(m.quoted.key)
            ?? runtime.store.getMessage({ ...m.quoted.key, fromMe: true });
        source = sidecarSourceOf(stored) ?? source;
    }
    return source;
}

async function runChecked(m, runtime) {
    const source = sourceOf(m, runtime);
    if (!source) {
        await m.reply('Balas video, audio, atau gambar dengan .sidecarverify dulu.');
        return;
    }
    const report = await verifySidecarRanges({
        body: source.body,
        mediaType: source.mediaType,
    });
    if (!report) {
        const kind = source.mediaType === 'image'
            ? 'scansSidecar (gambar JPEG progresif)'
            : 'streamingSidecar';
        await m.reply(
            `Media ${source.mediaType} itu tidak membawa ${kind} di pesan yang diterima bot, `
            + 'jadi tidak ada sidecar yang bisa diverifikasi. Media channel/plain dan kiriman '
            + 'aplikasi lama memang sering tanpa sidecar.',
        );
        return;
    }
    const lines = [
        `Sidecar ${report.kind} (${source.mediaType}): ${report.totalChunks} entri, `
        + `${report.checked.length} dicek lewat range download.`,
    ];
    for (const entry of report.checked) {
        lines.push(`entri ${entry.index}: ${entry.ok ? 'cocok' : 'TIDAK cocok'} (${entry.bytes} byte ciphertext diambil)`);
    }
    if (report.kind === 'scans' && report.checked.length < report.totalChunks) {
        lines.push(`Sisa ${report.totalChunks - report.checked.length} entri scan tidak dicek (batas per perintah).`);
    }
    const allOk = report.checked.every((entry) => entry.ok);
    lines.push(allOk
        ? 'Semua entri yang dicek valid, potongan file itu utuh sebelum didekripsi.'
        : 'Ada entri yang TIDAK cocok: potongan ciphertext berubah/rusak, WA Web akan menolak partial download ini.');
    await m.reply(lines.join('\n'));
}

export default {
    name: 'sidecarverify',
    aliases: ['verifysidecar', 'ceksidecar'],
    description: 'Verifikasi streamingSidecar/scansSidecar media yang dibalas lewat range download tanpa mengunduh file penuh.',
    category: 'tools',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     */
    async run(m, runtime) {
        await setProcessing(m, true);
        try {
            await runChecked(m, runtime);
        } catch (error) {
            await m.reply(`Gagal verifikasi sidecar: ${error?.message ?? error}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
