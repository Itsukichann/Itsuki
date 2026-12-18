/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { generateWAMessageFromContent } from '@whiskeysockets/baileys';

/**
 * Answer a channel question post as a follower. WA Web builds
 * `questionResponseMessage { key, text }`
 * (WAWebQuestionsGenerateQuestionResponseMessageProto) and the
 * fanout carries meta `questiontype: 'response'`, which the
 * Baileys patch adds on the newsletter relay. The parent post's
 * server_id rides as a stanza attribute when known.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Newsletter JID.
 * @param {object} parentKey - Key of the question post.
 * @param {string} text - Response text.
 * @returns {Promise<object>} The generated message.
 */
export async function sendNewsletterQuestionResponse(suki, jid, parentKey, text) {
    const message = generateWAMessageFromContent(jid, {
        questionResponseMessage: {
            key: {
                remoteJid: jid,
                fromMe: parentKey.fromMe === true,
                id: parentKey.id,
            },
            text,
        },
    }, { userJid: suki.user.id });
    const serverId = parentKey.server_id ?? parentKey.serverId;
    await suki.relayMessage(jid, message.message, {
        messageId: message.key.id,
        additionalAttributes: {
            type: 'text',
            ...(serverId !== undefined ? { server_id: String(serverId) } : {}),
        },
    });
    return message;
}
