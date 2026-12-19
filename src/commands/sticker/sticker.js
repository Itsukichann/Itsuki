/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { BotError } from '../../lib/errors.js';
import { convertToWebp, parseStickerText, stampSticker } from '../../lib/sticker-media.js';

const MAX_VIDEO_SECONDS = 10;

/**
 * Convert an image or video into a sticker. Baileys sends sticker
 * bytes as-is with an image/webp mimetype and performs no
 * conversion, so the command converts through the system ffmpeg
 * binary (the same binary Baileys itself uses for thumbnails)
 * and sends the result through the send adapter only. Media
 * already in webp form is sent unchanged. Videos longer than
 * 10 seconds are refused, judged from the message's own
 * duration field rather than by trimming.
 *
 * The converted WebP carries an EXIF watermark with the sticker
 * pack name and publisher. Names come from the command text
 * (`pack | author`), then the sticker section of config, then
 * the built-in defaults. When stamping fails the plain sticker
 * is sent.
 */
export default {
    name: 'sticker',
    aliases: ['s'],
    description: 'Ubah gambar/video menjadi stiker.',
    category: 'sticker',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} [runtime] - Router runtime: command text and sticker config.
     */
    async run(m, runtime) {
        const { text = '', sticker: stickerConfig } = runtime ?? {};
        if (typeof m.mediaSeconds === 'number' && m.mediaSeconds > MAX_VIDEO_SECONDS) {
            await m.reply('Kirim .sticker bersama gambar/video, atau reply gambar/video dengan .sticker. Video maks 10 detik.');
            return;
        }
        let media;
        try {
            media = await m.resolveMedia('buffer');
        } catch (error) {
            if (error instanceof BotError && error.code === 'no-media') {
                await m.reply('Kirim .sticker bersama gambar/video, atau reply gambar/video dengan .sticker.');
                return;
            }
            throw error;
        }
        if (!Buffer.isBuffer(media)) {
            throw new BotError('sticker-media-type', 'sticker conversion requires buffered media');
        }
        const webp = await convertToWebp(media);
        const { emojis } = parseStickerText(text);
        await m.reply({ sticker: stampSticker(webp, text, stickerConfig), ...(emojis ? { emojis } : {}) });
    },
};
