/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createCipheriv, hkdfSync, randomBytes } from 'node:crypto';

import { generateWAMessageFromContent } from '@whiskeysockets/baileys';

function varint(value) {
    const bytes = [];
    let remaining = BigInt(value);
    do {
        let byte = Number(remaining & 0x7fn);
        remaining >>= 7n;
        if (remaining > 0n) {
            byte |= 0x80;
        }
        bytes.push(byte);
    } while (remaining > 0n);
    return Buffer.from(bytes);
}

function bytesField(field, value) {
    const body = Buffer.isBuffer(value) ? value : Buffer.from(value);
    return Buffer.concat([varint((field << 3) | 2), varint(body.length), body]);
}

function stringField(field, value) {
    return bytesField(field, Buffer.from(value, 'utf8'));
}

function encodeMessageKey(key) {
    const parts = [];
    if (key.remoteJid) {
        parts.push(stringField(1, key.remoteJid));
    }
    if (key.fromMe) {
        parts.push(Buffer.concat([varint((2 << 3) | 0), varint(1)]));
    }
    if (key.id) {
        parts.push(stringField(3, key.id));
    }
    if (key.participant) {
        parts.push(stringField(4, key.participant));
    }
    return Buffer.concat(parts);
}

/**
 * Send an encrypted poll add-option addon for an existing poll.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Chat JID containing the poll.
 * @param {object} pollKey - Message key of the poll creation message.
 * @param {Buffer} messageSecret - Poll messageContextInfo.messageSecret.
 * @param {string} originalSender - Poll creator user JID.
 * @param {string} optionName - New option label.
 * @returns {Promise<object>} Sent message.
 */
export async function sendPollAddOption(suki, jid, pollKey, messageSecret, originalSender, optionName) {
    const addonSender = (suki.user?.lid ?? suki.user?.id)?.replace(/:\d+@/, '@');
    let originalSenderJid = originalSender;
    if (originalSender.endsWith('@s.whatsapp.net')) {
        const lid = await suki.signalRepository?.lidMapping?.getLIDForPN(originalSender).catch(() => null);
        if (lid) {
            originalSenderJid = lid;
        }
    }
    if (!addonSender) {
        throw new Error('identitas bot belum diketahui');
    }
    const option = stringField(1, optionName);
    const addOptionMessage = Buffer.concat([
        bytesField(1, encodeMessageKey(pollKey)),
        bytesField(2, option),
    ]);
    const plaintext = bytesField(121, addOptionMessage);
    const info = `${pollKey.id}${originalSenderJid}${addonSender}Poll Add Option`;
    const key = Buffer.from(hkdfSync('sha256', messageSecret, Buffer.alloc(32), Buffer.from(info), 32));
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encPayload = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
    const message = generateWAMessageFromContent(jid, {
        secretEncryptedMessage: {
            targetMessageKey: pollKey,
            secretEncType: 5,
            encPayload,
            encIv: iv,
        },
        messageContextInfo: {
            messageSecret: randomBytes(32),
            messageAssociation: {
                associationType: 20,
                parentMessageKey: pollKey,
            },
        },
    }, { userJid: suki.user.id });
    await suki.relayMessage(jid, message.message, {
        messageId: message.key.id,
        additionalAttributes: { type: 'poll' },
        additionalNodes: [{
            tag: 'meta',
            attrs: { message_association_type: 'poll_add_option', polltype: 'add_option' },
        }],
    });
    return message;
}
