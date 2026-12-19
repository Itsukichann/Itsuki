/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { randomBytes } from 'node:crypto';
import { generateWAMessageContent, generateWAMessageFromContent } from '@whiskeysockets/baileys';

/**
 * Send image/video media as an Instant: the uploaded media proto is
 * carried under instantImageMessage/instantVideoMessage instead of
 * imageMessage/videoMessage, matching the shape WhatsApp Web parses
 * (WAWebInstantsParseInstantImageMessageProto and its video twin).
 * Receivers expire it 24 hours after the message timestamp. The
 * upload itself uses the plain image/video media type; Baileys relay
 * already derives the instant_image/instant_video enc mediatype.
 * View-once and GIF playback are rejected by receivers, so neither
 * is ever set here.
 *
 * @param {object} options - Send options.
 * @param {object} options.suki - Baileys socket.
 * @param {string} options.chat - Destination JID.
 * @param {'image'|'video'} options.type - Media kind.
 * @param {Buffer} options.media - Media bytes.
 * @param {string} [options.mimetype] - Media MIME type.
 * @param {string} [options.caption] - Caption text.
 * @param {object} [options.quoted] - Message to quote.
 * @param {object} [options.store] - Store for persisting the sent message.
 * @returns {Promise<object>} The sent message.
 */
export async function sendInstantMedia({ suki, chat, type, media, mimetype, caption, quoted, store }) {
    const content = {
        [type]: media,
        ...(mimetype ? { mimetype } : {}),
        ...(caption ? { caption } : {}),
    };
    const protoContent = await generateWAMessageContent(content, {
        upload: suki.waUploadToServer,
        jid: chat,
    });
    const mediaProto = protoContent[`${type}Message`];
    delete mediaProto.viewOnce;
    if (type === 'video') {
        delete mediaProto.gifPlayback;
    }
    const message = generateWAMessageFromContent(chat, {
        [`instant${type === 'image' ? 'Image' : 'Video'}Message`]: mediaProto,
        messageContextInfo: { messageSecret: randomBytes(32) },
    }, { userJid: suki.user.id, quoted });
    await suki.relayMessage(chat, message.message, {
        messageId: message.key.id,
        additionalAttributes: { type: 'media' },
    });
    store?.putMessage?.(message);
    return message;
}
