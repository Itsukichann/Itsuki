/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Passive poll-vote TC metadata observation
 * (WAWebPollVoteTCMetadata). A vote carries
 * pollUpdateMessage.metadata{pollNameHash, lastEditStanzaId}
 * in the clear next to the encrypted vote: pollNameHash is
 * SHA-256 of the poll name the voter saw, and
 * lastEditStanzaId is the stanza id of the last poll edit
 * the voter had applied. Baileys 7.2.4 drops both fields when
 * it surfaces a vote through messages.update
 * (processMessageAddon keeps only senderTimestampMs), so this
 * reads the raw pollUpdateMessage on messages.upsert instead.
 *
 * Observe-only by design: a mismatch is recorded and logged,
 * never used to drop, reject, or re-emit a vote. The stored
 * poll name can legitimately lag an edit the bot has not
 * stored yet, so a mismatch is a signal, not a verdict on
 * the voter.
 */

import { createHash, timingSafeEqual } from 'node:crypto';

const OBSERVATIONS_SETTING = 'poll-vote-tc-observations';
const MAX_OBSERVATIONS = 100;
const POLL_VERSIONS = [
    'pollCreationMessageV6',
    'pollCreationMessageV5',
    'pollCreationMessageV3',
    'pollCreationMessageV2',
    'pollCreationMessage',
];

/**
 * @param {string} name - Poll name.
 * @returns {Buffer} SHA-256 of the UTF-8 poll name.
 */
export function pollNameHash(name) {
    return createHash('sha256').update(String(name), 'utf8').digest();
}

function bytesToBuffer(value) {
    if (!value) {
        return undefined;
    }
    if (Buffer.isBuffer(value)) {
        return value;
    }
    if (value instanceof Uint8Array) {
        return Buffer.from(value);
    }
    if (typeof value === 'string') {
        return Buffer.from(value, 'base64');
    }
    if (value.type === 'Buffer' && Array.isArray(value.data)) {
        return Buffer.from(value.data);
    }
    if (Array.isArray(value)) {
        return Buffer.from(value);
    }
    return undefined;
}

function unwrap(content) {
    let current = content;
    for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
        const inner = current.ephemeralMessage?.message
            ?? current.viewOnceMessage?.message
            ?? current.viewOnceMessageV2?.message
            ?? current.documentWithCaptionMessage?.message;
        if (!inner) {
            break;
        }
        current = inner;
    }
    return current;
}

/**
 * @param {object} parent - Stored poll message content.
 * @returns {string | undefined} Stored poll name, any version.
 */
export function storedPollName(parent) {
    for (const version of POLL_VERSIONS) {
        const name = parent?.[version]?.name;
        if (typeof name === 'string' && name) {
            return name;
        }
    }
    return undefined;
}

function editStanzaSetting(pollKey) {
    return `poll-last-edit:${pollKey?.remoteJid ?? ''}:${pollKey?.id ?? ''}`;
}

/**
 * Remember the stanza id of the newest known poll edit, so a
 * later vote's lastEditStanzaId can be compared against it.
 * Fed by .polledit sends and by received poll-edit envelopes
 * observed on upsert.
 *
 * @param {object} store - Bot store.
 * @param {object} pollKey - Poll creation key.
 * @param {string} editStanzaId - Edit stanza message id.
 * @returns {boolean} True when recorded.
 */
export function recordPollEditStanza(store, pollKey, editStanzaId) {
    if (!store?.setSetting || !pollKey?.id || !editStanzaId) {
        return false;
    }
    try {
        store.setSetting(editStanzaSetting(pollKey), String(editStanzaId));
        return true;
    } catch {
        return false;
    }
}

/**
 * @param {object} store - Bot store.
 * @param {object} pollKey - Poll creation key.
 * @returns {string | undefined} Newest known poll edit stanza id.
 */
export function knownPollEditStanza(store, pollKey) {
    try {
        return store?.getSetting?.(editStanzaSetting(pollKey)) || undefined;
    } catch {
        return undefined;
    }
}

/**
 * Classify one raw message's poll-vote TC metadata against
 * the stored poll. Returns undefined for non-vote messages.
 *
 * @param {object} message - Raw WAMessage.
 * @param {object} [store] - Bot store for the poll name and known edit.
 * @returns {object | undefined} Observation with hash/edit verdicts.
 */
export function classifyPollVoteTc(message, store) {
    const content = unwrap(message?.message);
    const update = content?.pollUpdateMessage;
    if (!update || typeof update !== 'object') {
        return undefined;
    }
    const pollKey = update.pollCreationMessageKey ?? {};
    const metadata = update.metadata && typeof update.metadata === 'object'
        ? update.metadata
        : undefined;
    const parent = pollKey.id
        ? store?.getMessage?.(pollKey)
            ?? store?.getMessage?.({ ...pollKey, fromMe: !(pollKey.fromMe === true) })
        : undefined;
    const name = storedPollName(parent);
    const hash = bytesToBuffer(metadata?.pollNameHash);
    let hashVerdict;
    if (!metadata || metadata.pollNameHash === undefined || metadata.pollNameHash === null) {
        hashVerdict = 'no-metadata';
    } else if (!hash || hash.length !== 32) {
        hashVerdict = 'malformed-hash';
    } else if (!name) {
        hashVerdict = 'unknown-poll';
    } else {
        hashVerdict = timingSafeEqual(hash, pollNameHash(name)) ? 'match' : 'mismatch';
    }
    const lastEditStanzaId = typeof metadata?.lastEditStanzaId === 'string' && metadata.lastEditStanzaId
        ? metadata.lastEditStanzaId
        : undefined;
    const knownEdit = knownPollEditStanza(store, pollKey);
    let lastEditVerdict;
    if (!lastEditStanzaId) {
        lastEditVerdict = 'absent';
    } else if (!knownEdit) {
        lastEditVerdict = 'unknown-edit';
    } else {
        lastEditVerdict = lastEditStanzaId === knownEdit ? 'match' : 'mismatch';
    }
    return {
        chat: message?.key?.remoteJid ?? pollKey.remoteJid,
        voter: message?.key?.participant ?? message?.key?.remoteJid,
        voteId: message?.key?.id,
        pollId: pollKey.id,
        pollName: name,
        hasMetadata: !!metadata,
        hashVerdict,
        hashPrefix: hash?.length ? hash.toString('hex').slice(0, 8) : undefined,
        lastEditStanzaId,
        knownEditStanzaId: knownEdit,
        lastEditVerdict,
        senderTimestampMs: Number(update.senderTimestampMs) || undefined,
    };
}

/**
 * @param {object} store - Bot store.
 * @param {object} observation - From classifyPollVoteTc.
 * @returns {boolean} True when newly recorded.
 */
export function recordPollVoteTcObservation(store, observation) {
    if (!store?.getSetting || !store?.setSetting || !observation) {
        return false;
    }
    const dedupe = `${observation.chat ?? ''}\n${observation.voteId ?? ''}`;
    let entries = [];
    try {
        entries = JSON.parse(store.getSetting(OBSERVATIONS_SETTING) || '[]');
    } catch {
        entries = [];
    }
    if (!Array.isArray(entries) || entries.some((entry) => entry.dedupe === dedupe)) {
        return false;
    }
    entries.push({ dedupe, at: Date.now(), ...observation });
    try {
        store.setSetting(OBSERVATIONS_SETTING, JSON.stringify(entries.slice(-MAX_OBSERVATIONS)));
        return true;
    } catch {
        return false;
    }
}

/**
 * @param {object} store - Bot store.
 * @param {number} [limit] - Newest entries to return.
 * @returns {object[]} Observations, newest first.
 */
export function listPollVoteTcObservations(store, limit = 20) {
    try {
        const entries = JSON.parse(store?.getSetting?.(OBSERVATIONS_SETTING) || '[]');
        return Array.isArray(entries) ? entries.slice(-limit).reverse() : [];
    } catch {
        return [];
    }
}

/**
 * Observe one raw incoming message: record a received
 * poll-edit envelope's stanza id, and classify + record a
 * poll vote's TC metadata. Never throws and never alters
 * the message, so vote handling downstream is untouched.
 *
 * @param {object} message - Raw WAMessage.
 * @param {object} ctx - Handler context.
 * @param {object} [ctx.store] - Bot store.
 * @param {object} [ctx.logger] - Bot logger.
 * @returns {object | undefined} Vote observation, when the message was a vote.
 */
export function observePollVoteTc(message, { store, logger } = {}) {
    try {
        const content = unwrap(message?.message);
        const envelope = content?.secretEncryptedMessage;
        if (Number(envelope?.secretEncType) === 4 && envelope.targetMessageKey?.id) {
            recordPollEditStanza(store, envelope.targetMessageKey, message?.key?.id);
            return undefined;
        }
        const observation = classifyPollVoteTc(message, store);
        if (!observation) {
            return undefined;
        }
        const recorded = recordPollVoteTcObservation(store, observation);
        logger?.info(
            { module: 'poll-vote-tc', ...observation, recorded },
            'poll vote TC metadata observed',
        );
        return observation;
    } catch {
        return undefined;
    }
}
