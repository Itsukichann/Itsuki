/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { setProcessing } from '../../lib/media-helpers.js';
import {
    STICKER_MAX_BYTES,
    STICKER_MAX_DECODED_BYTES,
    STICKER_MAX_DIMENSION,
    STICKER_MAX_FRAMES,
    validateReceivedSticker,
} from '../../lib/sticker-validate.js';

export default {
    name: 'stickercheck',
    aliases: ['ceksticker', 'stickeraman'],
    description: 'Validasi stiker yang di-reply sebelum didekode: ukuran, canvas, jumlah frame, budget decoded anti decompression-bomb, struktur RIFF, dan link hash sound-nya.',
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
            ?? m.quoted?.message?.audioStickerMessage?.message?.stickerMessage
            ?? m.message?.message?.stickerMessage;
        if (!sticker) {
            await m.reply('Balas stiker dengan .stickercheck dulu.');
            return;
        }
        if (sticker.isLottie || sticker.mimetype === 'application/was') {
            await m.reply('Stiker Lottie bukan WebP, validasi decompression-bomb WebP tidak berlaku.');
            return;
        }
        await setProcessing(m, true);
        try {
            const { media } = await m.downloadMedia('buffer', { skipStickerValidation: true });
            const report = validateReceivedSticker(media, { body: sticker });
            const lines = [
                `Validasi stiker: ${report.ok ? 'AMAN' : 'DITOLAK'}`,
                `Ukuran: ${report.bytes} byte (batas ${STICKER_MAX_BYTES})`,
                `Canvas: ${report.width ?? '?'}x${report.height ?? '?'} (batas ${STICKER_MAX_DIMENSION}px)`,
                `Frame: ${report.frames}${report.animated ? ' (animasi)' : ''} (batas ${STICKER_MAX_FRAMES})`,
                `Budget decoded RGBA: ${(report.decodedBytes / 1024 / 1024).toFixed(1)} MiB (batas ${STICKER_MAX_DECODED_BYTES / 1024 / 1024} MiB)`,
            ];
            if (sticker.audioMessage) {
                lines.push(report.sound.linked
                    ? 'Sound: EXIF sound-sha256 cocok dengan audioMessage fileSha256.'
                    : 'Sound: link hash TIDAK terbukti, lihat peringatan.');
            }
            for (const problem of report.problems) {
                lines.push(`Masalah: ${problem}`);
            }
            for (const warning of report.warnings) {
                lines.push(`Peringatan: ${warning}`);
            }
            if (report.ok && report.warnings.length === 0) {
                lines.push('Struktur RIFF utuh dan semua batas aman, stiker aman didekode.');
            }
            await m.reply(lines.join('\n'));
        } catch (error) {
            await m.reply(`Gagal validasi stiker: ${error?.message ?? error}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
