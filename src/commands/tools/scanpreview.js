/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { setProcessing } from '../../lib/media-helpers.js';
import { sidecarSourceOf } from '../../lib/media-integrity.js';
import { decryptProgressiveScans } from '../../lib/progressive-scan.js';

function sourceOf(m, runtime) {
    let source = sidecarSourceOf(m.quoted?.message)
        ?? sidecarSourceOf(m.message?.message);
    if (!source?.body?.scansSidecar && m.quoted?.key?.id && runtime?.store?.getMessage) {
        const stored = runtime.store.getMessage(m.quoted.key)
            ?? runtime.store.getMessage({ ...m.quoted.key, fromMe: true });
        source = sidecarSourceOf(stored) ?? source;
    }
    return source;
}

export default {
    name: 'scanpreview',
    aliases: ['scan1', 'cekscan'],
    description: 'Dekripsi scan pertama JPEG progresif yang di-reply saja (range download + validasi HMAC per scan), tanpa mengunduh gambar penuh. Tambah angka untuk scan berikutnya, mis. .scanpreview 3.',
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
        const source = sourceOf(m, runtime);
        if (!source || source.mediaType !== 'image' || !source.body.scansSidecar) {
            await m.reply('Balas gambar JPEG progresif yang membawa scansSidecar dengan .scanpreview dulu. Gambar biasa/channel sering tidak membawa sidecar scan.');
            return;
        }
        const requested = Number.parseInt(runtime?.text ?? '', 10);
        const throughScan = Number.isInteger(requested) && requested > 0 ? requested - 1 : 0;
        await setProcessing(m, true);
        try {
            const result = await decryptProgressiveScans(source.body, { throughScan });
            await m.reply({
                image: result.bytes,
                caption: `Scan ${result.scansChecked} dari ${result.totalScans} JPEG progresif, `
                    + `HMAC per scan valid, ${result.fetchedBytes} byte ciphertext diambil `
                    + `untuk ${result.prefixBytes} byte prefix${result.appendedEoi ? ' (+EOI)' : ''}.`,
            });
        } catch (error) {
            await m.reply(`Gagal dekripsi scan: ${error?.message ?? error}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
