/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { BotError } from '../../lib/errors.js';
import {
    convertToMp3,
    setProcessing,
} from '../../lib/media-helpers.js';

const MAX_INPUT_BYTES = 100 * 1024 * 1024;
const INSTRUCTION =
    'Kirim .tomp3 bersama video, audio, atau voice note, atau reply media itu dengan .tomp3. Maksimal 100 MB.';

/**
 * Whether the bytes already are MP3, by ID3 tag or frame sync.
 *
 * @param {Buffer} bytes - File bytes.
 * @returns {boolean}
 */
function isMp3(bytes) {
    if (bytes.length < 3) {
        return false;
    }
    if (bytes.toString('ascii', 0, 3) === 'ID3') {
        return true;
    }
    return bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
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
        throw new BotError('tomp3-media-type', 'tomp3 requires buffered media');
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
    // Baileys defaults an audio message without mimetype to opus,
    // which WhatsApp renders as a voice note; audio/mp4 keeps it
    // a regular audio file.
    if (mime === 'audio/mpeg' || isMp3(media)) {
        await m.reply({ audio: media, mimetype: 'audio/mp4' });
        return;
    }
    const audio = await convertToMp3(media, { checkAudio: true, timeoutMs: 300_000 });
    if (audio === null) {
        await m.reply('Medianya tidak punya suara, jadi tidak ada yang bisa dijadikan MP3.');
        return;
    }
    await m.reply({ audio, mimetype: 'audio/mp4' });
}

/**
 * Convert the command's own or quoted video, audio, or voice note
 * to MP3 and send it back as a regular audio file.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 */
export default {
    name: 'tomp3',
    aliases: ['mp3'],
    description: 'Ubah video, audio, atau voice note jadi MP3.',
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
            await m.reply('Gagal mengonversi ke MP3. Coba media lain ya.');
        } finally {
            await setProcessing(m, false);
        }
    },
};
