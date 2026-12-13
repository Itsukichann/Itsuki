import { BotError } from '../../lib/errors.js';
import { upscaleImage } from '../../lib/hd-upscale.js';

const MAX_INPUT_BYTES = 25 * 1024 * 1024;
const INSTRUCTION =
    'Kirim .hd bersama foto atau stiker, atau reply gambar itu dengan .hd. Maksimal 25 MB.';

/**
 * Set or clear the processing reaction on the command message.
 * The reaction is cosmetic only; a failed react must never break
 * the upscale.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {boolean} on - True to show the clock, false to remove it.
 */
async function setProcessing(m, on) {
    try {
        await m.react(on ? '🕒' : '');
    } catch {
        // Reaction is cosmetic; ignore failures.
    }
}

async function runChecked(m) {
    let downloaded = null;
    try {
        downloaded = await m.downloadMedia('buffer');
    } catch (error) {
        if (error instanceof BotError && error.code === 'no-media') {
            downloaded = null;
        } else {
            throw error;
        }
    }
    if (downloaded === null) {
        await m.reply(INSTRUCTION);
        return;
    }
    const { type, media, mimetype } = downloaded;
    if (!Buffer.isBuffer(media)) {
        throw new BotError('hd-media-type', 'hd requires buffered media');
    }
    const mime = mimetype || '';
    if (type !== 'image' && type !== 'sticker' && !mime.startsWith('image/')) {
        await m.reply(INSTRUCTION);
        return;
    }
    if (media.length > MAX_INPUT_BYTES) {
        await m.reply('Gambarnya lebih dari 25 MB, terlalu besar untuk di-HD.');
        return;
    }
    let result;
    try {
        result = await upscaleImage(media);
    } catch (error) {
        if (error instanceof BotError && error.code === 'hd-busy') {
            await m.reply('Sedang ada gambar lain yang di-HD, coba lagi sebentar ya.');
            return;
        }
        throw error;
    }
    const caption = result.ai
        ? `${result.width}×${result.height} • AI 4x`
        : `${result.width}×${result.height} • ffmpeg (AI sedang tidak bisa dipakai)`;
    await m.reply({ image: result.image, caption });
}

/**
 * Upscale the command's own or quoted image 4x and send it back.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 */
export default {
    name: 'hd',
    aliases: [],
    description: 'Perbesar dan pertajam gambar 4x dengan AI.',
    category: 'tools',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 30000,
    async run(m) {
        await setProcessing(m, true);
        try {
            await runChecked(m);
        } catch {
            await m.reply('Gagal meng-HD gambar. Coba gambar lain ya.');
        } finally {
            await setProcessing(m, false);
        }
    },
};
