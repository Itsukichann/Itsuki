/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Creator poll edit send. WA Web builds it in
 * WAWebPollEditEncryptMsgData.createEncryptedPollEditMsgData:
 * the plaintext is a protocolMessage{type: MESSAGE_EDIT,
 * editedMessage: {pollCreationMessageV3|V6}} encrypted as an
 * addon of kind PollEditDecrypted with use case 'Poll Edit',
 * carried in secretEncryptedMessage secretEncType POLL_EDIT
 * (4). Baileys 7.2.4 decrypts that kind
 * (decryptMessageAddon 'pollEdit') but has no send helper, so
 * the envelope is built here on Baileys'
 * messageSecretCrypto.encryptAddon.
 *
 * Options that arrived through poll add-option are dropped
 * from the edit payload: receivers keep added options
 * separately and re-apply them over the edited creation
 * options, so echoing them in the payload would duplicate
 * them. Added labels are tracked in the store setting below;
 * recordAddedPollOption is the one-line hook for the
 * add-option receive/send paths to call.
 */

import { proto } from '@whiskeysockets/baileys';

import { recordPollEditStanza } from './poll-vote-tc.js';
import { creatorTargetKey, encryptSecretEdit, relaySecretEdit } from './secret-edit-send.js';

const POLL_VERSIONS = [
    'pollCreationMessageV6',
    'pollCreationMessageV5',
    'pollCreationMessageV3',
    'pollCreationMessageV2',
    'pollCreationMessage',
];
const KEPT_FIELDS = [
    'selectableOptionsCount',
    'pollContentType',
    'pollType',
    'endTime',
    'hideParticipantName',
    'allowAddOption',
    'shuffleOptions',
];

function addedSetting(pollKey) {
    return `poll-added-options:${pollKey?.remoteJid ?? ''}:${pollKey?.id ?? ''}`;
}

/**
 * Remember an option label that reached a poll through poll
 * add-option, so a later creator edit drops it from the edit
 * payload instead of duplicating it on receivers.
 *
 * @param {object} store - Bot store.
 * @param {object} pollKey - Poll creation key.
 * @param {string} optionName - Added option label.
 * @returns {boolean} True when recorded.
 */
export function recordAddedPollOption(store, pollKey, optionName) {
    if (!store?.getSetting || !store?.setSetting || !pollKey?.id || !optionName) {
        return false;
    }
    const labels = addedPollOptionNames(store, pollKey);
    if (labels.includes(optionName)) {
        return false;
    }
    try {
        store.setSetting(addedSetting(pollKey), JSON.stringify([...labels, optionName]));
        return true;
    } catch {
        return false;
    }
}

/**
 * @param {object} store - Bot store.
 * @param {object} pollKey - Poll creation key.
 * @returns {string[]} Tracked add-option labels for the poll.
 */
export function addedPollOptionNames(store, pollKey) {
    try {
        const labels = JSON.parse(store?.getSetting?.(addedSetting(pollKey)) || '[]');
        return Array.isArray(labels) ? labels.filter((label) => typeof label === 'string') : [];
    } catch {
        return [];
    }
}

/**
 * Parse .polledit text: `Nama baru` renames only,
 * `Nama baru | Opsi1 | Opsi2` renames and replaces the
 * creation options, `| Opsi1 | Opsi2` replaces options only.
 *
 * @param {string} text - Command text after .polledit.
 * @returns {{name?: string, options?: string[]}} Parsed edit.
 */
export function parsePollEditText(text) {
    const raw = String(text ?? '').trim();
    if (!raw) {
        throw new Error('Reply poll bot lalu ketik .polledit Nama baru, atau .polledit Nama baru | Opsi1 | Opsi2.');
    }
    const parts = raw.split('|').map((part) => part.trim());
    const [name, ...options] = parts;
    if (parts.length > 1) {
        const labels = options.filter(Boolean);
        if (labels.length < 2) {
            throw new Error('Opsi pengganti minimal 2: .polledit Nama baru | Opsi1 | Opsi2.');
        }
        if (new Set(labels).size !== labels.length) {
            throw new Error('Opsi pengganti tidak boleh ada yang sama persis.');
        }
        return { name: name || undefined, options: labels };
    }
    return { name };
}

/**
 * Build the edited poll creation payload. The version is
 * normalized to pollCreationMessageV6 for a V6 poll and
 * pollCreationMessageV3 otherwise, matching the WA Web edit
 * shape; encKey, contextInfo, and correctAnswer never ride
 * along. Tracked add-option labels are dropped from the
 * options, whether the options were copied from the stored
 * poll or listed explicitly.
 *
 * @param {object} parent - Stored poll message content.
 * @param {object} edit - Replacement fields.
 * @param {string} [edit.name] - New poll name.
 * @param {string[]} [edit.options] - New creation option labels.
 * @param {object} [opts] - Extra inputs.
 * @param {string[]} [opts.addedOptionNames] - Add-option labels to drop.
 * @returns {{version: string, poll: object, droppedAddedOptions: string[]}} Edited payload.
 */
export function buildPollEdit(parent, edit, { addedOptionNames = [] } = {}) {
    const sourceVersion = POLL_VERSIONS.find((version) => parent?.[version]);
    if (!sourceVersion) {
        throw new Error('Pesan yang direply bukan poll, atau poll-nya tidak ada di store.');
    }
    const current = parent[sourceVersion];
    const isImagePoll = Number(current.pollContentType) === 2
        || (current.options ?? []).some((option) => option?.optionHash);
    if (edit.options?.length && isImagePoll) {
        throw new Error('Opsi poll gambar tidak bisa diganti lewat edit (hash gambarnya ikut opsi lama); ganti namanya saja.');
    }
    const added = new Set(addedOptionNames);
    const baseOptions = edit.options?.length
        ? edit.options.map((optionName) => ({ optionName }))
        : (current.options ?? []).map((option) => ({ ...option }));
    const droppedAddedOptions = [];
    const options = baseOptions.filter((option) => {
        if (added.has(option.optionName)) {
            droppedAddedOptions.push(option.optionName);
            return false;
        }
        return true;
    });
    if (options.length < 2) {
        throw new Error('Poll hasil edit harus punya minimal 2 opsi bawaan (opsi hasil add-option tidak dihitung).');
    }
    const name = edit.name ?? current.name;
    if (!name) {
        throw new Error('Nama poll hasil edit tidak boleh kosong.');
    }
    const poll = { name, options };
    for (const field of KEPT_FIELDS) {
        if (current[field] !== undefined && current[field] !== null) {
            poll[field] = current[field];
        }
    }
    if (Number(poll.selectableOptionsCount) > options.length) {
        poll.selectableOptionsCount = options.length;
    }
    return {
        version: sourceVersion === 'pollCreationMessageV6'
            ? 'pollCreationMessageV6'
            : 'pollCreationMessageV3',
        poll,
        droppedAddedOptions,
    };
}

/**
 * Send a creator poll edit for a poll the bot created. The
 * outer messageContextInfo carries the parent message
 * secret, as the secret message edit does, so receivers can
 * validate the addon reporting token; the earlier send used
 * a fresh random secret there and a fromMe=false target key.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Chat JID.
 * @param {object} quotedKey - Quoted poll key.
 * @param {Buffer} secret - Poll message secret.
 * @param {object} parent - Stored poll message content.
 * @param {object} edit - Replacement fields, see buildPollEdit.
 * @param {object} [opts] - Extra inputs.
 * @param {object} [opts.store] - Store for added-option tracking and edit stanza record.
 * @returns {Promise<{message: object, version: string, poll: object, droppedAddedOptions: string[]}>} Sent edit and payload.
 */
export async function sendCreatorPollEdit(suki, jid, quotedKey, secret, parent, edit, { store } = {}) {
    const targetKey = creatorTargetKey(quotedKey, jid);
    const built = buildPollEdit(parent, edit, {
        addedOptionNames: addedPollOptionNames(store, targetKey),
    });
    const plaintext = proto.Message.encode({
        protocolMessage: {
            key: targetKey,
            type: 14,
            editedMessage: { [built.version]: built.poll },
            timestampMs: Date.now(),
        },
    }).finish();
    const { encPayload, encIv } = await encryptSecretEdit(suki, {
        targetKey,
        secret,
        plaintext,
        useCase: 'Poll Edit',
    });
    const message = await relaySecretEdit(suki, jid, {
        secretEncryptedMessage: {
            targetMessageKey: targetKey,
            encPayload,
            encIv,
            secretEncType: 4,
        },
        messageContextInfo: { messageSecret: secret },
    }, {
        additionalAttributes: { type: 'poll' },
        additionalNodes: [{ tag: 'meta', attrs: { polltype: 'edit' } }],
    }, { kind: 'poll-edit', innerPlaintext: plaintext, messageSecret: secret });
    recordPollEditStanza(store, targetKey, message.key.id);
    return { message, ...built };
}

/**
 * Reflect a sent poll edit in the stored poll, re-appending
 * tracked add-option labels so vote-by-name and the TC
 * name-hash check see the poll as receivers do. Best-effort:
 * if WhatsApp rejects the edit, the stored copy is ahead of
 * the chat until the next stored copy of the poll.
 *
 * @param {object} store - Bot store.
 * @param {object} targetKey - Poll creation key.
 * @param {object} parent - Stored poll message content before the edit.
 * @param {object} built - Result of buildPollEdit/sendCreatorPollEdit.
 * @param {number} [timestamp] - Message timestamp for the stored copy.
 * @returns {boolean} True when the stored poll was updated.
 */
export function applyPollEditToStored(store, targetKey, parent, built, timestamp) {
    try {
        const added = addedPollOptionNames(store, targetKey)
            .filter((label) => !built.poll.options.some((option) => option.optionName === label))
            .map((optionName) => ({ optionName }));
        const message = {
            ...parent,
            [built.version]: { ...built.poll, options: [...built.poll.options, ...added] },
        };
        for (const version of POLL_VERSIONS) {
            if (version !== built.version) {
                delete message[version];
            }
        }
        store.putMessage({ key: targetKey, message, messageTimestamp: timestamp });
        return true;
    } catch {
        return false;
    }
}
