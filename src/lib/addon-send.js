/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createCipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';

import { generateWAMessageFromContent, proto } from '@whiskeysockets/baileys';

import { isBotTarget } from './group-admin.js';

const AAD_USE_CASES = new Set(['Poll Vote', 'Event Response']);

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

function secretBuffer(secret) {
    if (secret instanceof Uint8Array) {
        return Buffer.from(secret);
    }
    if (typeof secret === 'string') {
        return Buffer.from(secret, 'base64');
    }
    if (secret?.type === 'Buffer' && Array.isArray(secret.data)) {
        return Buffer.from(secret.data);
    }
    return undefined;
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
    const secret = secretBuffer(parent?.messageContextInfo?.messageSecret);
    return parent && secret?.length === 32 ? { parent, secret } : undefined;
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
        return store?.getMessage?.({ ...quoted.key, fromMe: true }) !== undefined;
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
    const info = `${parentKey.id}${original}${addonSender}${useCase}`;
    const key = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(32), Buffer.from(info), 32));
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    if (AAD_USE_CASES.has(useCase)) {
        cipher.setAAD(Buffer.from(`${parentKey.id}\0${addonSender}`));
    }
    const encPayload = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
    return { encPayload, encIv: iv, addonSender, originalSender: original };
}

async function relay(suki, jid, content, options = {}) {
    const message = generateWAMessageFromContent(jid, content, { userJid: suki.user.id });
    await suki.relayMessage(jid, message.message, { messageId: message.key.id, ...options });
    return message;
}

function authorOf(key, jid, suki) {
    return key.fromMe === true ? (suki.user?.lid ?? suki.user?.id) : (key.participant ?? jid);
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
export async function sendPollVote(suki, jid, pollKey, secret, optionNames) {
    const plaintext = proto.Message.PollVoteMessage.encode({
        selectedOptions: optionNames.map((name) => createHash('sha256').update(name).digest()),
    }).finish();
    const { encPayload, encIv } = await encryptAddon(suki, {
        parentKey: pollKey,
        secret,
        originalSender: authorOf(pollKey, jid, suki),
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
export async function sendEventResponse(suki, jid, eventKey, secret, response) {
    const plaintext = proto.Message.EventResponseMessage.encode({
        response,
        timestampMs: Date.now(),
    }).finish();
    const { encPayload, encIv } = await encryptAddon(suki, {
        parentKey: eventKey,
        secret,
        originalSender: authorOf(eventKey, jid, suki),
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
export async function sendEncComment(suki, jid, parentKey, secret, text) {
    const ownSecret = randomBytes(32);
    const plaintext = proto.Message.encode({
        conversation: text,
        messageContextInfo: { messageSecret: ownSecret },
    }).finish();
    const { encPayload, encIv, originalSender } = await encryptAddon(suki, {
        parentKey,
        secret,
        originalSender: authorOf(parentKey, jid, suki),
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
    });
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

/**
 * Edit a poll the bot created (name and/or options).
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Chat JID.
 * @param {object} pollKey - Poll creation key.
 * @param {Buffer} secret - Poll message secret.
 * @param {object} parent - Stored poll message content.
 * @param {object} edit - Replacement fields.
 * @param {string} [edit.name] - New poll name.
 * @param {string[]} [edit.options] - New option labels.
 * @returns {Promise<object>} Sent message.
 */
export async function sendPollEdit(suki, jid, pollKey, secret, parent, edit) {
    const found = findPoll(parent);
    if (!found) {
        throw new Error('poll tidak ditemukan di store');
    }
    const poll = { ...found.poll };
    delete poll.correctAnswer;
    if (edit.name) {
        poll.name = edit.name;
    }
    if (edit.options?.length) {
        poll.options = edit.options.map((optionName) => ({ optionName }));
    }
    const plaintext = proto.Message.encode({
        protocolMessage: {
            key: pollKey,
            type: 14,
            editedMessage: { [found.version]: poll },
            timestampMs: Date.now(),
        },
    }).finish();
    const { encPayload, encIv } = await encryptAddon(suki, {
        parentKey: pollKey,
        secret,
        originalSender: suki.user?.lid ?? suki.user?.id,
        plaintext,
        useCase: 'Poll Edit',
    });
    return relay(suki, jid, {
        secretEncryptedMessage: {
            targetMessageKey: pollKey,
            encPayload,
            encIv,
            secretEncType: 4,
        },
        messageContextInfo: { messageSecret: randomBytes(32) },
    }, {
        additionalAttributes: { type: 'poll' },
        additionalNodes: [{ tag: 'meta', attrs: { polltype: 'edit' } }],
    });
}

/**
 * Edit an event the bot created.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Chat JID.
 * @param {object} eventKey - Event creation key.
 * @param {Buffer} secret - Event message secret.
 * @param {object} parent - Stored event message content.
 * @param {object} edit - Replacement fields.
 * @param {string} [edit.name] - New event name.
 * @param {string} [edit.description] - New description.
 * @param {boolean} [edit.isCanceled] - Cancel flag.
 * @returns {Promise<object>} Sent message.
 */
export async function sendEventEdit(suki, jid, eventKey, secret, parent, edit) {
    const current = parent?.eventMessage;
    if (!current) {
        throw new Error('event tidak ditemukan di store');
    }
    const eventMessage = {
        ...current,
        isCanceled: edit.isCanceled ?? current.isCanceled ?? false,
    };
    if (edit.name) {
        eventMessage.name = edit.name;
    }
    if (edit.description !== undefined) {
        eventMessage.description = edit.description;
    }
    const plaintext = proto.Message.encode({
        protocolMessage: {
            key: eventKey,
            type: 14,
            editedMessage: { eventMessage },
            timestampMs: Date.now(),
        },
    }).finish();
    const { encPayload, encIv } = await encryptAddon(suki, {
        parentKey: eventKey,
        secret,
        originalSender: suki.user?.lid ?? suki.user?.id,
        plaintext,
        useCase: 'Event Edit',
    });
    return relay(suki, jid, {
        secretEncryptedMessage: {
            targetMessageKey: eventKey,
            encPayload,
            encIv,
            secretEncType: 1,
        },
    }, {
        additionalAttributes: { type: 'event', edit: '1' },
        additionalNodes: [{ tag: 'meta', attrs: { event_type: 'edit' } }],
    });
}
