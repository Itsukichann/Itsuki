/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { normalizeMessageContent } from '@whiskeysockets/baileys';
import { BotError } from '../../lib/errors.js';
import { setProcessing } from '../../lib/media-helpers.js';
import { sendSpoilerMedia } from '../../lib/spoiler-media.js';

const MAX_INPUT_BYTES = 100 * 1024 * 1024;
const INSTRUCTION =
    'Kirim .spoiler bersama gambar atau video, atau reply gambar/video itu dengan .spoiler [caption]. Medianya tersembunyi sampai diketuk.';

async function runChecked(m, runtime) {
    if (m.chat.endsWith('@newsletter') || m.chat.endsWith('@broadcast')) {
        await m.reply('Spoiler media tidak bisa dikirim ke channel, broadcast, atau status.');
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
    if (!Buffer.isBuffer(media) || !(type === 'image' || type === 'video')) {
        await m.reply(INSTRUCTION);
        return;
    }
    if (media.length > MAX_INPUT_BYTES) {
        await m.reply('Medianya lebih dari 100 MB, terlalu besar untuk spoiler media.');
        return;
    }
    const original = normalizeMessageContent(m.message?.message)
        || normalizeMessageContent(m.quoted?.message)
        || {};
    const caption = String(runtime?.text ?? '').trim() || undefined;
    await sendSpoilerMedia({
        suki: runtime.suki,
        chat: m.chat,
        type,
        media,
        mimetype: type === 'video' ? 'video/mp4' : mimetype || undefined,
        caption,
        gifPlayback: type === 'video' && Boolean(original.videoMessage?.gifPlayback),
        quoted: m.message,
        store: runtime.store,
    });
}

/**
 * Re-send the message's or quoted message's image or video as
 * spoiler media, hidden until tapped.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} runtime - Command runtime.
 */
export default {
    name: 'spoiler',
    aliases: [],
    description: 'Kirim gambar atau video sebagai spoiler, tersembunyi sampai diketuk.',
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
            await m.reply('Gagal mengirim spoiler media. Coba media lain ya.');
        } finally {
            await setProcessing(m, false);
        }
    },
};
