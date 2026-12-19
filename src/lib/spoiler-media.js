/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { randomBytes } from 'node:crypto';
import { generateWAMessageContent, generateWAMessageFromContent } from '@whiskeysockets/baileys';

/**
 * Send image/video media as a spoiler: the proto content is wrapped
 * in spoilerMessage and carries contextInfo.isSpoiler, matching the
 * shape WhatsApp Web generates. A caption, when given, is wrapped in
 * spoiler formatting. Baileys has no send API for this, but its relay
 * already derives the enc mediatype through the spoiler wrapper.
 *
 * @param {object} options - Send options.
 * @param {object} options.suki - Baileys socket.
 * @param {string} options.chat - Destination JID.
 * @param {'image'|'video'} options.type - Media kind.
 * @param {Buffer} options.media - Media bytes.
 * @param {string} [options.mimetype] - Media MIME type.
 * @param {string} [options.caption] - Caption text, spoiler-wrapped.
 * @param {boolean} [options.gifPlayback] - Keep GIF playback for video.
 * @param {object} [options.quoted] - Message to quote.
 * @param {object} [options.store] - Store for persisting the sent message.
 * @returns {Promise<object>} The sent message.
 */
export async function sendSpoilerMedia({ suki, chat, type, media, mimetype, caption, gifPlayback, quoted, store }) {
    const content = {
        [type]: media,
        ...(mimetype ? { mimetype } : {}),
        ...(caption ? { caption: `||${caption}||` } : {}),
        ...(type === 'video' && gifPlayback ? { gifPlayback: true } : {}),
        contextInfo: { isSpoiler: true },
    };
    const protoContent = await generateWAMessageContent(content, {
        upload: suki.waUploadToServer,
        jid: chat,
    });
    const message = generateWAMessageFromContent(chat, {
        spoilerMessage: { message: protoContent },
        messageContextInfo: { messageSecret: randomBytes(32) },
    }, { userJid: suki.user.id, quoted });
    await suki.relayMessage(chat, message.message, {
        messageId: message.key.id,
        additionalAttributes: { type: 'media' },
    });
    store?.putMessage?.(message);
    return message;
}
