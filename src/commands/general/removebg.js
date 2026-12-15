/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { BotError } from '../../lib/errors.js';
import { loadScraper } from '../../scrapers/index.js';
import {
    setProcessing,
} from '../../lib/media-helpers.js';

const INSTRUCTION =
    'Kirim .removebg bersama gambar, atau reply gambar dengan .removebg. Formatnya PNG, JPG, atau WebP, maksimal 15 MB.';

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
        throw new BotError('removebg-media-type', 'removebg requires buffered media');
    }
    const mime = mimetype || '';
    if (type !== 'image' && type !== 'sticker' && !mime.startsWith('image/')) {
        await m.reply(INSTRUCTION);
        return;
    }
    const { removeBackground } = await loadScraper('bgremove');
    const result = await removeBackground(media, { mimeType: mime || null });
    if (!result.ok) {
        await m.reply(`Gagal menghapus background: ${result.error ?? 'terjadi kesalahan.'}`);
        return;
    }
    await m.reply({ image: result.image });
}

/**
 * Remove the background of the command's own or quoted image
 * through the bgremove scraper and send the transparent PNG back
 * as a regular photo.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 */
export default {
    name: 'removebg',
    aliases: ['rbg'],
    description: 'Hapus background gambar jadi transparan.',
    category: 'general',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 30000,
    async run(m) {
        await setProcessing(m, true);
        try {
            await runChecked(m);
        } catch (error) {
            await m.reply(`Gagal menghapus background: ${error?.message ?? 'terjadi kesalahan.'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
