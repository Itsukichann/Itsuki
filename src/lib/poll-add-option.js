/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { randomBytes } from 'node:crypto';

import {
    decryptMessageAddon,
    generateWAMessageFromContent,
    makeAddonParentLookup,
    messageSecretCrypto,
    proto,
} from '@whiskeysockets/baileys';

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
    const plaintext = proto.Message.encode({
        pollAddOptionMessage: {
            pollCreationMessageKey: {
                ...(pollKey.remoteJid ? { remoteJid: pollKey.remoteJid } : {}),
                ...(pollKey.fromMe ? { fromMe: true } : {}),
                ...(pollKey.id ? { id: pollKey.id } : {}),
                ...(pollKey.participant ? { participant: pollKey.participant } : {}),
            },
            addOption: { optionName },
        },
    }).finish();
    const iv = randomBytes(12);
    const encPayload = Buffer.from(messageSecretCrypto.encryptAddon(
        plaintext,
        messageSecret,
        iv,
        pollKey.id,
        { originalSender: originalSenderJid, addonSender },
        'Poll Add Option',
    ));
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

const POLL_VERSIONS = [
    'pollCreationMessageV6',
    'pollCreationMessageV5',
    'pollCreationMessageV3',
    'pollCreationMessageV2',
    'pollCreationMessage',
];

/**
 * Append an added option to the stored poll so vote-by-name and
 * vote-by-number see it. Applies to options the bot adds itself
 * (whose echo is fromMe and never re-emitted) and received ones.
 *
 * @param {object} store - Store handle.
 * @param {object} parentKey - Poll creation key.
 * @param {string} optionName - Added option label.
 * @param {number} [timestamp] - Message timestamp for the stored copy.
 * @returns {boolean} True when the stored poll was updated.
 */
export function appendPollOption(store, parentKey, optionName, timestamp) {
    try {
        const parent = parentKey && (store?.getMessage?.(parentKey)
            ?? store?.getMessage?.({ ...parentKey, fromMe: !(parentKey.fromMe === true) }));
        const version = parent && POLL_VERSIONS.find((field) => parent[field]);
        if (!version || (parent[version].options ?? []).some((option) => option.optionName === optionName)) {
            return false;
        }
        parent[version].options = [...(parent[version].options ?? []), { optionName }];
        store.putMessage({ key: parentKey, message: parent, messageTimestamp: timestamp });
        return true;
    } catch {
        return false;
    }
}

/**
 * Decrypt a received poll add-option addon (secretEncType 5)
 * through Baileys' addon decryption, which tries the LID/PN
 * forms of both senders and reads the parent secret from the
 * bot store or Baileys' own message-secret store.
 *
 * @param {object} suki - Baileys socket.
 * @param {object} store - Store handle.
 * @param {object} message - Incoming WAMessage carrying secretEncryptedMessage.
 * @returns {Promise<{optionName: string, targetKey: object} | undefined>} Added option, or undefined when undecryptable.
 */
export async function decryptPollAddOption(suki, store, message) {
    const envelope = message?.message?.secretEncryptedMessage;
    if (Number(envelope?.secretEncType) !== 5 || !envelope.targetMessageKey?.id || !suki?.user?.id) {
        return undefined;
    }
    const result = await decryptMessageAddon({
        key: message.key,
        message: message.message,
        messageTimestamp: message.messageTimestamp,
    }, {
        me: { id: suki.user.id, lid: suki.user.lid },
        getParent: makeAddonParentLookup(async (key) => store?.getMessage?.(key)),
        getStoredParent: suki.messageSecretStore
            ? (key) => suki.messageSecretStore.get(key)
            : undefined,
        lidMapping: {
            getLIDForPN: async (jid) => store?.getLIDForPN?.(jid)
                ?? await suki.signalRepository?.lidMapping?.getLIDForPN?.(jid),
            getPNForLID: async (jid) => store?.getPNForLID?.(jid)
                ?? await suki.signalRepository?.lidMapping?.getPNForLID?.(jid),
        },
    });
    const optionName = result.ok
        ? result.message.pollAddOptionMessage?.addOption?.optionName
        : undefined;
    return typeof optionName === 'string'
        ? { optionName, targetKey: result.targetKey }
        : undefined;
}
