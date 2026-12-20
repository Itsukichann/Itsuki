/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Creator event edit send, following
 * WAWebCreateEncryptedEventEditMsgData: the plaintext is a
 * protocolMessage{type: MESSAGE_EDIT, editedMessage:
 * {eventMessage}} encrypted as an addon with use case
 * 'Event Edit', carried in secretEncryptedMessage
 * secretEncType EVENT_EDIT (1). Baileys 7.2.4 decrypts that
 * kind (decryptMessageAddon 'eventEdit') but has no send
 * helper, so the envelope is built here on Baileys'
 * messageSecretCrypto.encryptAddon.
 *
 * Diffs against the earlier send in addon-send.js, which
 * .eventedit was reported broken with: the target key now
 * carries fromMe=true (quoted keys hardcode false, naming
 * the chat partner as author in a DM), the outer
 * messageContextInfo carries the parent message secret like
 * the secret message edit (it was absent, so the reporting
 * token had no secret to validate against), and the edited
 * eventMessage is whitelisted instead of spreading the
 * stored copy, so contextInfo never rides along.
 */

import { proto } from '@whiskeysockets/baileys';

import { creatorTargetKey, encryptSecretEdit, relaySecretEdit } from './secret-edit-send.js';

const KEPT_FIELDS = [
    'isCanceled',
    'name',
    'description',
    'location',
    'joinLink',
    'startTime',
    'endTime',
    'extraGuestsAllowed',
    'isScheduleCall',
    'hasReminder',
    'reminderOffsetSec',
];

/**
 * Parse .eventedit text: `batal` cancels, `aktif` un-cancels,
 * `Nama baru | Deskripsi baru` edits both, `| Deskripsi`
 * edits the description only, and a `-` description clears
 * it.
 *
 * @param {string} text - Command text after .eventedit.
 * @returns {{name?: string, description?: string, isCanceled?: boolean}} Parsed edit.
 */
export function parseEventEditText(text) {
    const raw = String(text ?? '').trim();
    if (!raw) {
        throw new Error('Reply event bot lalu ketik .eventedit Nama baru | Deskripsi baru, .eventedit batal, atau .eventedit aktif.');
    }
    const lowered = raw.toLowerCase();
    if (lowered === 'batal') {
        return { isCanceled: true };
    }
    if (lowered === 'aktif') {
        return { isCanceled: false };
    }
    const [name, description] = raw.split('|').map((part) => part.trim());
    const edit = {
        name: name || undefined,
        description: description === '-' ? '' : description || undefined,
    };
    if (!edit.name && edit.description === undefined) {
        throw new Error('Tidak ada yang diubah: .eventedit Nama baru | Deskripsi baru.');
    }
    return edit;
}

/**
 * Build the edited eventMessage payload from the stored
 * event, applying the replacement fields over the kept
 * event fields only.
 *
 * @param {object} parent - Stored event message content.
 * @param {object} edit - Replacement fields.
 * @param {string} [edit.name] - New event name.
 * @param {string} [edit.description] - New description; empty clears it.
 * @param {boolean} [edit.isCanceled] - Cancel flag.
 * @returns {object} Edited eventMessage.
 */
export function buildEventEdit(parent, edit) {
    const current = parent?.eventMessage;
    if (!current) {
        throw new Error('Pesan yang direply bukan event, atau event-nya tidak ada di store.');
    }
    const eventMessage = {};
    for (const field of KEPT_FIELDS) {
        if (current[field] !== undefined && current[field] !== null) {
            eventMessage[field] = current[field];
        }
    }
    if (edit.name) {
        eventMessage.name = edit.name;
    }
    if (edit.description !== undefined) {
        eventMessage.description = edit.description;
    }
    eventMessage.isCanceled = edit.isCanceled ?? current.isCanceled ?? false;
    if (!eventMessage.name) {
        throw new Error('Nama event hasil edit tidak boleh kosong.');
    }
    return eventMessage;
}

/**
 * Send a creator event edit for an event the bot created.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Chat JID.
 * @param {object} quotedKey - Quoted event key.
 * @param {Buffer} secret - Event message secret.
 * @param {object} parent - Stored event message content.
 * @param {object} edit - Replacement fields, see buildEventEdit.
 * @returns {Promise<{message: object, eventMessage: object}>} Sent edit and payload.
 */
export async function sendCreatorEventEdit(suki, jid, quotedKey, secret, parent, edit) {
    const targetKey = creatorTargetKey(quotedKey, jid);
    const eventMessage = buildEventEdit(parent, edit);
    const plaintext = proto.Message.encode({
        protocolMessage: {
            key: targetKey,
            type: 14,
            editedMessage: { eventMessage },
            timestampMs: Date.now(),
        },
    }).finish();
    const { encPayload, encIv } = await encryptSecretEdit(suki, {
        targetKey,
        secret,
        plaintext,
        useCase: 'Event Edit',
    });
    const message = await relaySecretEdit(suki, jid, {
        secretEncryptedMessage: {
            targetMessageKey: targetKey,
            encPayload,
            encIv,
            secretEncType: 1,
        },
        messageContextInfo: { messageSecret: secret },
    }, {
        additionalAttributes: { type: 'event', edit: '1' },
        additionalNodes: [{ tag: 'meta', attrs: { event_type: 'edit' } }],
    }, { kind: 'event-edit', innerPlaintext: plaintext, messageSecret: secret });
    return { message, eventMessage };
}

/**
 * Reflect a sent event edit in the stored event. Best-effort:
 * if WhatsApp rejects the edit, the stored copy is ahead of
 * the chat until the next stored copy of the event.
 *
 * @param {object} store - Bot store.
 * @param {object} targetKey - Event creation key.
 * @param {object} parent - Stored event message content before the edit.
 * @param {object} eventMessage - Edited eventMessage payload.
 * @param {number} [timestamp] - Message timestamp for the stored copy.
 * @returns {boolean} True when the stored event was updated.
 */
export function applyEventEditToStored(store, targetKey, parent, eventMessage, timestamp) {
    try {
        store.putMessage({
            key: targetKey,
            message: { ...parent, eventMessage },
            messageTimestamp: timestamp,
        });
        return true;
    } catch {
        return false;
    }
}
