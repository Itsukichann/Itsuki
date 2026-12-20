/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash, randomBytes } from 'node:crypto';

import {
    generateWAMessageFromContent,
    messageSecretCrypto,
    proto,
    toMessageSecretBytes,
} from '@whiskeysockets/baileys';

import { isBotTarget } from './group-admin.js';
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
 * Resolve a stored parent message and its message secret.
 *
 * @param {object} store - Store handle.
 * @param {object} key - Parent message key.
 * @returns {{parent: object, secret: Buffer} | undefined} Parent content and secret.
 */
export function parentSecret(store, key) {
    const parent = store?.getMessage?.(key)
        ?? store?.getMessage?.({ ...key, fromMe: !(key.fromMe === true) });
    const bytes = toMessageSecretBytes(parent?.messageContextInfo?.messageSecret);
    return parent && bytes?.length === 32 ? { parent, secret: Buffer.from(bytes) } : undefined;
}


/**
 * Whether a quoted parent was created by the bot account. Quoted
 * keys never carry fromMe, so identity comes from the quoted
 * participant (PN or LID, mapped) or a stored fromMe copy.
 *
 * @param {object} suki - Baileys socket.
 * @param {object} store - Store handle.
 * @param {object} quoted - Quoted message context.
 * @returns {boolean} True when the bot created the parent.
 */
export function botCreatedParent(suki, store, quoted) {
    if (!quoted?.key) {
        return false;
    }
    if (quoted.key.fromMe === true || isBotTarget(suki, quoted.sender, store)) {
        return true;
    }
    try {
        // getMessage falls back to the opposite fromMe row, so it
        // cannot prove bot authorship; hasOwnMessage is exact.
        return store?.hasOwnMessage?.(quoted.key) === true;
    } catch {
        return false;
    }
}

async function encryptAddon(suki, { parentKey, secret, originalSender, plaintext, useCase }) {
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
    return { encPayload, encIv: iv, addonSender, originalSender: original };
}

async function relay(suki, jid, content, options = {}, reporting = undefined) {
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

function authorOf(key, jid, suki, store, quotedSender) {
    // Quoted keys hardcode fromMe=false, so in a DM a bot-created
    // parent would otherwise resolve to the chat partner.
    if (key.fromMe === true || botCreatedParent(suki, store, { key, sender: quotedSender })) {
        return suki.user?.lid ?? suki.user?.id;
    }
    return quotedSender ?? key.participant ?? jid;
}

/**
 * Vote on a poll as the bot account.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Chat JID.
 * @param {object} pollKey - Poll creation key.
 * @param {Buffer} secret - Poll message secret.
 * @param {string[]} optionNames - Selected option labels; empty clears the vote.
 * @returns {Promise<object>} Sent message.
 */
export async function sendPollVote(suki, jid, pollKey, secret, optionNames, ctx = {}) {
    const plaintext = proto.Message.PollVoteMessage.encode({
        selectedOptions: optionNames.filter((name) => typeof name === 'string' && name).map((name) => createHash('sha256').update(name).digest()),
    }).finish();
    const { encPayload, encIv } = await encryptAddon(suki, {
        parentKey: pollKey,
        secret,
        originalSender: authorOf(pollKey, jid, suki, ctx.store, ctx.quotedSender),
        plaintext,
        useCase: 'Poll Vote',
    });
    return relay(suki, jid, {
        pollUpdateMessage: {
            pollCreationMessageKey: pollKey,
            vote: { encPayload, encIv },
            senderTimestampMs: Date.now(),
        },
    }, {
        additionalAttributes: { type: 'poll' },
        additionalNodes: [{ tag: 'meta', attrs: { polltype: 'vote' } }],
    });
}

/**
 * Respond to an event as the bot account.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Chat JID.
 * @param {object} eventKey - Event creation key.
 * @param {Buffer} secret - Event message secret.
 * @param {number} response - 1 going, 2 not going, 3 maybe.
 * @returns {Promise<object>} Sent message.
 */
export async function sendEventResponse(suki, jid, eventKey, secret, response, ctx = {}) {
    const plaintext = proto.Message.EventResponseMessage.encode({
        response,
        timestampMs: Date.now(),
    }).finish();
    const { encPayload, encIv } = await encryptAddon(suki, {
        parentKey: eventKey,
        secret,
        originalSender: authorOf(eventKey, jid, suki, ctx.store, ctx.quotedSender),
        plaintext,
        useCase: 'Event Response',
    });
    return relay(suki, jid, {
        encEventResponseMessage: {
            eventCreationMessageKey: eventKey,
            encPayload,
            encIv,
        },
    }, {
        additionalAttributes: { type: 'event' },
        additionalNodes: [{ tag: 'meta', attrs: { event_type: 'response' } }],
    });
}

/**
 * Comment on a message through the encrypted comment addon.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Chat JID.
 * @param {object} parentKey - Commented message key.
 * @param {Buffer} secret - Parent message secret.
 * @param {string} text - Comment body.
 * @returns {Promise<object>} Sent message.
 */
export async function sendEncComment(suki, jid, parentKey, secret, text, ctx = {}) {
    const ownSecret = randomBytes(32);
    const plaintext = proto.Message.encode({
        conversation: text,
        messageContextInfo: { messageSecret: ownSecret },
    }).finish();
    const { encPayload, encIv, originalSender } = await encryptAddon(suki, {
        parentKey,
        secret,
        originalSender: authorOf(parentKey, jid, suki, ctx.store, ctx.quotedSender),
        plaintext,
        useCase: 'Enc Comment',
    });
    return relay(suki, jid, {
        encCommentMessage: { targetMessageKey: parentKey, encPayload, encIv },
        messageContextInfo: { messageSecret: ownSecret },
    }, {
        additionalNodes: [{
            tag: 'meta',
            attrs: { thread_msg_id: parentKey.id, thread_msg_sender_jid: originalSender },
        }],
    }, { kind: 'comment', innerPlaintext: plaintext, messageSecret: ownSecret });
}

const POLL_VERSIONS = [
    'pollCreationMessageV6',
    'pollCreationMessageV5',
    'pollCreationMessageV3',
    'pollCreationMessageV2',
    'pollCreationMessage',
];

/**
 * Find the poll creation payload inside stored message content.
 *
 * @param {object} parent - Stored message content.
 * @returns {{version: string, poll: object} | undefined} Version field and poll payload.
 */
export function findPoll(parent) {
    for (const version of POLL_VERSIONS) {
        if (parent?.[version]) {
            return { version, poll: parent[version] };
        }
    }
    return undefined;
}
