/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { isValidWebp } from '../../lib/sticker-exif.js';
import { webpHashWithoutMetadata } from '../../lib/sticker-hash.js';

export default {
    name: 'stickerhash',
    aliases: ['hashsticker'],
    description: 'Hash kanonis stiker tanpa metadata EXIF/XMP (algoritma WA Web) dibanding fileSha256 aslinya: balas stiker dengan .stickerhash.',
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
            ?? m.message?.message?.stickerMessage;
        if (!sticker) {
            await m.reply('Balas stiker dengan .stickerhash dulu.');
            return;
        }
        if (sticker.mimetype === 'application/was') {
            await m.reply('Stiker Lottie memakai algoritma hash lain di WA Web, bukan WebP tanpa metadata.');
            return;
        }
        try {
            const { type, media } = await m.downloadMedia('buffer');
            if (type !== 'sticker' || !isValidWebp(media)) {
                await m.reply('Media itu bukan stiker WebP yang valid.');
                return;
            }
            const result = webpHashWithoutMetadata(media);
            const declared = sticker.fileSha256
                ? Buffer.from(sticker.fileSha256).toString('base64')
                : undefined;
            const lines = [
                'Hash stiker:',
                `fileSha256 (raw): ${result.rawHash}`,
                `tanpa metadata: ${result.hash}`,
            ];
            if (declared) {
                lines.push(`fileSha256 di pesan: ${declared} (${declared === result.rawHash ? 'cocok' : 'TIDAK cocok dengan unduhan'})`);
            }
            lines.push(result.cutChunk
                ? `Chunk ${result.cutChunk} dipotong; yang di-hash ${result.hashedBytes} dari ${media.length} byte. Stiker gambar sama dengan pack/author beda akan sama hash tanpa metadatanya.`
                : 'Tidak ada chunk EXIF/XMP, hash kanonis sama dengan raw.');
            await m.reply(lines.join('\n'));
        } catch (error) {
            await m.reply(`Gagal mengunduh stiker: ${error?.message ?? error}`);
        }
    },
};
