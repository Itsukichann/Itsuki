/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { BotError } from '../../lib/errors.js';
import {
    convertToVoiceNote,
    setProcessing,
} from '../../lib/media-helpers.js';

const MAX_INPUT_BYTES = 100 * 1024 * 1024;
const INSTRUCTION =
    'Kirim .tovn bersama video, audio, atau voice note, atau reply media itu dengan .tovn. Maksimal 100 MB.';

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
        throw new BotError('tovn-media-type', 'tovn requires buffered media');
    }
    const mime = mimetype || '';
    const convertible = type === 'video'
        || type === 'audio'
        || mime.startsWith('video/')
        || mime.startsWith('audio/');
    if (!convertible) {
        await m.reply(INSTRUCTION);
        return;
    }
    if (media.length > MAX_INPUT_BYTES) {
        await m.reply('Medianya lebih dari 100 MB, terlalu besar untuk dikonversi.');
        return;
    }
    const converted = await convertToVoiceNote(media);
    if (converted === null) {
        await m.reply('Medianya tidak punya suara, jadi tidak bisa dijadikan voice note.');
        return;
    }
    await m.reply({
        audio: converted.audio,
        mimetype: 'audio/ogg; codecs=opus',
        ptt: true,
        waveform: converted.waveform,
    });
}

/**
 * Convert the command's own or quoted video, audio, or voice note
 * to a voice note and send it back.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 */
export default {
    name: 'tovn',
    aliases: ['vn'],
    description: 'Ubah video, audio, atau voice note jadi voice note.',
    category: 'tools',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m) {
        await setProcessing(m, true);
        try {
            await runChecked(m);
        } catch {
            await m.reply('Gagal mengonversi ke voice note. Coba media lain ya.');
        } finally {
            await setProcessing(m, false);
        }
    },
};
