/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { randomBytes } from 'node:crypto';

import {
    generateWAMessageFromContent,
    messageSecretCrypto,
} from '@whiskeysockets/baileys';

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

/**
 * Target key for an edit of a message the bot created. Quoted
 * keys hardcode fromMe=false, so a DM target would otherwise
 * name the chat partner as the author and the receiver would
 * reject the edit as coming from someone other than the
 * creator; the secret message edit (.secedit) normalizes the
 * same way.
 *
 * @param {object} quotedKey - Quoted parent message key.
 * @param {string} jid - Chat JID.
 * @returns {object} Creator-perspective target key.
 */
export function creatorTargetKey(quotedKey, jid) {
    return { ...quotedKey, remoteJid: jid, fromMe: true };
}

/**
 * Encrypt an edit plaintext with the parent message secret
 * through Baileys' messageSecretCrypto.encryptAddon, the same
 * primitive the poll add-option and secret message edit sends
 * use; Baileys 7.2.4 decrypts poll/event edits
 * (decryptMessageAddon kinds pollEdit/eventEdit) but has no
 * send helper for them.
 *
 * @param {object} suki - Baileys socket.
 * @param {object} opts - Encryption inputs.
 * @param {object} opts.targetKey - Parent message key.
 * @param {Buffer} opts.secret - Parent message secret.
 * @param {Uint8Array} opts.plaintext - Encoded inner Message.
 * @param {string} opts.useCase - Addon use case, e.g. 'Poll Edit'.
 * @returns {Promise<{encPayload: Buffer, encIv: Buffer}>} Encrypted payload and IV.
 */
export async function encryptSecretEdit(suki, { targetKey, secret, plaintext, useCase }) {
    const addonSender = plainJid(suki.user?.lid ?? suki.user?.id);
    const originalSender = await lidForm(suki, suki.user?.lid ?? suki.user?.id);
    if (!addonSender || !originalSender) {
        throw new Error('identitas pengirim belum diketahui');
    }
    const encIv = randomBytes(12);
    const encPayload = Buffer.from(messageSecretCrypto.encryptAddon(
        plaintext,
        secret,
        encIv,
        targetKey.id,
        { originalSender, addonSender },
        useCase,
    ));
    return { encPayload, encIv };
}

/**
 * Relay a secret-encrypted edit envelope, attaching the addon
 * reporting token computed from the inner plaintext when WA
 * Web would send one. A reporting failure never blocks the
 * edit itself.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Chat JID.
 * @param {object} content - Envelope message content.
 * @param {object} options - Relay options (attrs/nodes).
 * @param {object} [reporting] - Reporting inputs for addonReportingNode.
 * @returns {Promise<object>} Sent message.
 */
export async function relaySecretEdit(suki, jid, content, options = {}, reporting = undefined) {
    const message = generateWAMessageFromContent(jid, content, { userJid: suki.user.id });
    const additionalNodes = [...(options.additionalNodes ?? [])];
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
            // A missing reporting token must not block the edit.
        }
    }
    await suki.relayMessage(jid, message.message, {
        messageId: message.key.id,
        ...options,
        ...(additionalNodes.length ? { additionalNodes } : {}),
    });
    return message;
}
