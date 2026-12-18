/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { BotError } from '../../lib/errors.js';
import { setProcessing } from '../../lib/media-helpers.js';
import { buildMotionParts, sendMotionPhoto } from '../../lib/motion-photo.js';

const MAX_INPUT_BYTES = 100 * 1024 * 1024;
const INSTRUCTION =
    'Kirim .motion bersama GIF atau video, atau reply GIF/video itu dengan .motion [caption]. Durasi motion mengikuti media aslinya.';

async function runChecked(m, runtime) {
    if (m.chat.endsWith('@newsletter') || m.chat.endsWith('@broadcast')) {
        await m.reply('Motion photo tidak bisa dikirim ke channel, broadcast, atau status.');
        return;
    }
    let downloaded = null;
    try {
        downloaded = await m.downloadMedia('buffer');
    } catch (error) {
        if (!(error instanceof BotError && error.code === 'no-media')) {
            throw error;
        }
    }
    if (downloaded === null) {
        await m.reply(INSTRUCTION);
        return;
    }
    const { type, media, mimetype } = downloaded;
    const mime = mimetype || '';
    if (!Buffer.isBuffer(media) || !(type === 'video' || mime.startsWith('video/') || mime === 'image/gif')) {
        await m.reply(INSTRUCTION);
        return;
    }
    if (media.length > MAX_INPUT_BYTES) {
        await m.reply('Medianya lebih dari 100 MB, terlalu besar untuk motion photo.');
        return;
    }
    const built = await buildMotionParts(media);
    if (built === null) {
        await m.reply('Gagal membuat motion photo dari media itu. Coba GIF atau video lain ya.');
        return;
    }
    const caption = String(runtime?.text ?? '').trim() || undefined;
    const { motionSent } = await sendMotionPhoto(m, { ...built, caption });
    if (!motionSent) {
        await m.reply('Foto utamanya sudah terkirim, tapi bagian motion-nya gagal terkirim.');
    }
}

/**
 * Send a WhatsApp motion photo: the middle frame as the visible
 * parent image and the full source clip as the hidden motion child.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} runtime - Command runtime.
 */
export default {
    name: 'motion',
    aliases: ['motionphoto'],
    description: 'Ubah GIF atau video jadi motion photo dengan durasi aslinya.',
    category: 'tools',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, runtime) {
        await setProcessing(m, true);
        try {
            await runChecked(m, runtime);
        } catch {
            await m.reply('Gagal membuat motion photo. Coba media lain ya.');
        } finally {
            await setProcessing(m, false);
        }
    },
};
