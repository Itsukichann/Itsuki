/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { randomBytes } from 'node:crypto';

import {
    generateWAMessageFromContent,
    messageSecretCrypto,
    proto,
} from '@whiskeysockets/baileys';

import { botCreatedParent } from './addon-send.js';
import { addonReportingNode } from './reporting-addon.js';

function plainJid(jid) {
    return typeof jid === 'string' ? jid.replace(/:\d+@/, '@') : undefined;
}

async function lidForm(suki, jid) {
    const plain = plainJid(jid);
    if (!plain || !plain.endsWith('@s.whatsapp.net')) {
        return plain;
    }
    const lid = await suki.signalRepository?.lidMapping?.getLIDForPN(plain).catch(() => null);
    return plainJid(lid) ?? plain;
}

async function encrypt(suki, { parentKey, secret, originalSender, plaintext, useCase }) {
    const addonSender = plainJid(suki.user?.lid ?? suki.user?.id);
    const original = await lidForm(suki, originalSender);
    if (!addonSender || !original) {
        throw new Error('identitas pengirim belum diketahui');
    }
    const iv = randomBytes(12);
    const encPayload = Buffer.from(messageSecretCrypto.encryptAddon(
        plaintext,
        secret,
        iv,
        parentKey.id,
        { originalSender: original, addonSender },
        useCase,
    ));
    return { encPayload, encIv: iv };
}

async function relay(suki, jid, content, options, reporting) {
    const message = generateWAMessageFromContent(jid, content, { userJid: suki.user.id });
    const additionalNodes = [];
    if (reporting) {
        try {
            const node = addonReportingNode({
                ...reporting,
                stanzaId: message.key.id,
                senderJid: plainJid(suki.user?.lid ?? suki.user?.id),
                remoteJid: jid,
            });
            if (node) {
                additionalNodes.push(node);
            }
        } catch {
            // A missing reporting token must not block the addon.
        }
    }
    await suki.relayMessage(jid, message.message, {
        messageId: message.key.id,
        ...options,
        ...(additionalNodes.length ? { additionalNodes } : {}),
    });
    return message;
}

/**
 * Whether a group is a community announcement group, where WA
 * Web encrypts reactions (WAWebReactionEncryptMsgData checks
 * group metadata isCag; Baileys exposes it as
 * isCommunityAnnounce from the default_sub_group node).
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Group JID.
 * @returns {Promise<boolean | undefined>} True/false when metadata
 *     was read, undefined when detection was unavailable.
 */
export async function isAnnouncementGroup(suki, jid) {
    try {
        const metadata = await suki.groupMetadata(jid);
        return typeof metadata?.isCommunityAnnounce === 'boolean'
            ? metadata.isCommunityAnnounce
            : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Send an encrypted reaction (encReactionMessage) as the bot
 * account, the form WA Web uses in community announcement
 * groups. The inner ReactionMessage carries only text and
 * senderTimestampMs (WAWebReactionEncryptMsgData); the stanza
 * carries type="reaction" and no reporting token
 * (WAWebAddonEncryption).
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Chat JID.
 * @param {object} quoted - Quoted message context.
 * @param {Buffer} secret - Parent message secret.
 * @param {string} text - Emoji; empty removes the reaction.
 * @param {object} [store] - Store handle.
 * @returns {Promise<object>} Sent message.
 */
export async function sendEncReaction(suki, jid, quoted, secret, text, store) {
    const own = botCreatedParent(suki, store, quoted);
    const parentKey = { ...quoted.key, remoteJid: jid, fromMe: own };
    const plaintext = proto.Message.ReactionMessage.encode({
        text,
        senderTimestampMs: Date.now(),
    }).finish();
    const { encPayload, encIv } = await encrypt(suki, {
        parentKey,
        secret,
        originalSender: own
            ? suki.user?.lid ?? suki.user?.id
            : quoted.sender ?? quoted.key.participant ?? jid,
        plaintext,
        useCase: 'Enc Reaction',
    });
    return relay(suki, jid, {
        encReactionMessage: { targetMessageKey: parentKey, encPayload, encIv },
    }, {
        additionalAttributes: { type: 'reaction' },
    });
}

function editedMessage(parent, text) {
    if (parent?.imageMessage) {
        return { imageMessage: { caption: text } };
    }
    if (parent?.videoMessage) {
        return { videoMessage: { caption: text } };
    }
    if (parent?.documentWithCaptionMessage || parent?.documentMessage) {
        return { documentWithCaptionMessage: { message: { documentMessage: { caption: text } } } };
    }
    return { extendedTextMessage: { text } };
}

/**
 * Edit a message the bot created through the modern
 * secret-encrypted edit (secretEncryptedMessage, secretEncType
 * MESSAGE_EDIT), as WA Web builds it in
 * WAWebCreateEncryptedMessageEditMsgData and
 * WAWebGenerateSecretMessageEditProto: the inner protocolMessage
 * carries the edited content, the outer messageContextInfo
 * carries the parent message secret, and the stanza carries
 * edit="1" plus the addon reporting token.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Chat JID.
 * @param {object} quoted - Quoted message context.
 * @param {Buffer} secret - Parent message secret.
 * @param {object} parent - Stored parent message content.
 * @param {string} text - Replacement text or caption.
 * @returns {Promise<object>} Sent message.
 */
export async function sendSecretEdit(suki, jid, quoted, secret, parent, text) {
    const parentKey = { ...quoted.key, remoteJid: jid, fromMe: true };
    const plaintext = proto.Message.encode({
        protocolMessage: {
            key: parentKey,
            type: 14,
            editedMessage: editedMessage(parent, text),
            timestampMs: Date.now(),
        },
    }).finish();
    const { encPayload, encIv } = await encrypt(suki, {
        parentKey,
        secret,
        originalSender: suki.user?.lid ?? suki.user?.id,
        plaintext,
        useCase: 'Message Edit',
    });
    return relay(suki, jid, {
        secretEncryptedMessage: {
            targetMessageKey: parentKey,
            encPayload,
            encIv,
            secretEncType: 2,
        },
        messageContextInfo: { messageSecret: secret },
    }, {
        additionalAttributes: { edit: '1' },
    }, { kind: 'message-edit', innerPlaintext: plaintext, messageSecret: secret });
}
