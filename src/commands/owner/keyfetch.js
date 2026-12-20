/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { probeKeyFetch } from '../../lib/key-fetch-probe.js';

/**
 * @param {object} report - Result from probeKeyFetch.
 * @returns {string} Owner-facing result lines.
 */
function formatReport(report) {
    const lines = [
        `Probe key_fetch (${report.wireJid}):`,
        `Device diprobe: ${report.devicesProbed.map((device) => `${device.id} (registration ${device.registrationId}${device.fromSession ? ', dari sesi' : ', mismatch paksa'})`).join(', ')}`,
    ];
    if (report.bundles.length === 0) {
        lines.push(report.forcedMismatch
            ? 'Server tidak mengembalikan bundle untuk mismatch paksa itu.'
            : 'Server tidak memberi bundle baru; registrasi device yang diprobe masih sama dengan sesi bot.');
    }
    for (const bundle of report.bundles) {
        lines.push(
            `- ${bundle.jid}: bundle baru, registration ${bundle.registrationId ?? '?'}, signed pre-key id ${bundle.signedPreKeyId ?? '?'}, one-time pre-key ${bundle.hasPreKey ? `id ${bundle.preKeyId ?? '?'}` : 'tidak ada'}, identity fingerprint ${bundle.identityFingerprint ?? '-'}, attestation AEA: ${bundle.aeaEvidence}`,
        );
    }
    for (const error of report.errors) {
        lines.push(`- ${error.jid ?? 'query'}: ${error.code ? `error ${error.code} ` : ''}${error.text ?? 'tidak ada keterangan'}`);
    }
    lines.push(
        '',
        'Probe satu iq, metadata saja: bundle yang kembali tidak dijadikan sesi dan tidak disimpan. Untuk benar-benar memperbarui sesi basi pakai .fetchkeys.',
    );
    return lines.join('\n');
}

export default {
    name: 'keyfetch',
    aliases: ['keyfetchprobe'],
    description: 'Probe key_fetch missing-prekeys satu kontak tanpa membuat sesi: .keyfetch <nomor>, mention, atau balas pesan kontak (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {string[]} [runtime.args] - Words after the command.
     * @param {string} [runtime.prefix] - Command prefix for the usage text.
     */
    async run(m, runtime) {
        const prefix = runtime?.prefix ?? '.';
        const digits = String(runtime?.args?.[0] ?? '').replace(/^\+/, '').replace(/[\s-]/g, '');
        let target;
        if (/^\d{5,15}$/.test(digits)) {
            target = `${digits}@s.whatsapp.net`;
        } else if (m.mentions?.[0]) {
            target = m.mentions[0];
        } else if (m.quoted?.key?.participant || m.quoted?.sender) {
            target = m.quoted.key.participant ?? m.quoted.sender;
        } else if (!m.isGroup && m.chat.endsWith('@s.whatsapp.net')) {
            target = m.chat;
        }
        if (!target) {
            await m.reply(`Pakai ${prefix}keyfetch <nomor>, mention kontaknya, balas pesan kontak dengan ${prefix}keyfetch, atau jalankan di DM kontak.`);
            return;
        }
        try {
            const report = await probeKeyFetch(runtime.suki, target);
            await m.reply(formatReport(report));
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal probe key_fetch${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
    },
};
