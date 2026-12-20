/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { ZIP_LIMITS, extractBoundedZip, summarizeLottie } from '../../lib/bounded-zip.js';
import { setProcessing } from '../../lib/media-helpers.js';

export default {
    name: 'wascheck',
    aliases: ['lottiecheck', 'cekwas'],
    description: 'Ekstrak ZIP stiker Lottie (.was) dalam memori dengan batas keras: entri, ukuran, rasio, nama aman, ringkasan animasi.',
    category: 'sticker',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     */
    async run(m) {
        const sticker = m.quoted?.message?.stickerMessage
            ?? m.quoted?.message?.lottieStickerMessage?.message?.stickerMessage
            ?? m.message?.message?.stickerMessage;
        if (!sticker) {
            await m.reply('Balas stiker Lottie dengan .wascheck dulu.');
            return;
        }
        if (!sticker.isLottie && sticker.mimetype !== 'application/was') {
            await m.reply('Stiker itu bukan Lottie (.was); pakai .stickercheck untuk WebP.');
            return;
        }
        await setProcessing(m, true);
        try {
            const { media } = await m.downloadMedia('buffer', { skipStickerValidation: true });
            const { entries, totalBytes } = extractBoundedZip(media);
            const lottie = summarizeLottie(entries);
            const lines = [
                `ZIP .was aman diekstrak dalam memori: ${entries.length} entri (batas ${ZIP_LIMITS.maxEntries}), total ${totalBytes} byte (batas ${ZIP_LIMITS.maxTotalBytes}).`,
            ];
            for (const entry of entries.slice(0, 20)) {
                lines.push(`- ${entry.name}: ${entry.uncompressedSize} byte, metode ${entry.method === 8 ? 'deflate' : entry.method === 0 ? 'stored' : entry.method}`);
            }
            if (lottie?.validJson) {
                lines.push(`Lottie ${lottie.entry}: ${lottie.width ?? '?'}x${lottie.height ?? '?'}, ${lottie.frameRate ?? '?'} fps, durasi ${lottie.durationSeconds ?? '?'} detik, ${lottie.layers} layer, ${lottie.assets} asset.`);
            } else if (lottie) {
                lines.push(`JSON ${lottie.entry} tidak valid sebagai Lottie.`);
            } else {
                lines.push('Tidak ada JSON Lottie di dalam arsip.');
            }
            lines.push('Tidak ada file yang ditulis ke disk.');
            await m.reply(lines.join('\n'));
        } catch (error) {
            await m.reply(`ZIP .was ditolak: ${error?.message ?? error}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
