/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Parked poll votes for not-yet-known added options.
 * WA Web parks a vote whose selected option hashes do not
 * resolve against the poll it holds
 * (WAWebPendingPollVoteResolution.hasUnresolvedOptions,
 * settleParkedVotes) and drains it when the add-option
 * lands (WAWebResolvePendingPollVotesForAddedOptions:
 * dependency id is the hex option hash, votes older than
 * the add-option message are dropped, still-unresolved
 * hashes re-park). Baileys 7.2.4 decrypts votes and emits
 * messages.update pollUpdates with raw selectedOptions
 * hashes, but keeps no parked state and never re-resolves
 * a vote after an option appears.
 *
 * Safe version: bookkeeping only. Unresolved hashes are
 * parked in a store setting and rechecked against the
 * stored poll whenever resolution is triggered; a parked
 * vote is marked resolved with the option names it now
 * matches. Nothing is re-emitted, re-counted, or sent, so
 * the existing vote handling cannot double-count.
 */

import { createHash } from 'node:crypto';

const SETTING = 'poll-parked-votes';
const MAX_PARKED = 200;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const POLL_VERSIONS = [
    'pollCreationMessageV6',
    'pollCreationMessageV5',
    'pollCreationMessageV3',
    'pollCreationMessageV2',
    'pollCreationMessage',
];

/**
 * @param {string} name - Poll option label.
 * @returns {string} Hex SHA-256 option hash, WA Web's dependency id form.
 */
export function optionHashHex(name) {
    return createHash('sha256').update(String(name), 'utf8').digest('hex');
}

function hashHexOf(value) {
    if (!value) {
        return undefined;
    }
    if (value instanceof Uint8Array) {
        return Buffer.from(value).toString('hex');
    }
    if (typeof value === 'string') {
        return /^[0-9a-f]{64}$/i.test(value) ? value.toLowerCase() : undefined;
    }
    if (Array.isArray(value.data)) {
        return Buffer.from(value.data).toString('hex');
    }
    return undefined;
}

/**
 * Option name by hash for one stored poll message.
 *
 * @param {object} parent - Stored poll creation message content.
 * @returns {Map<string, string>} Hex hash to option label.
 */
export function pollOptionNamesByHash(parent) {
    const names = new Map();
    const version = POLL_VERSIONS.find((field) => parent?.[field]);
    for (const option of parent?.[version]?.options ?? []) {
        const name = option?.optionName;
        if (typeof name !== 'string' || !name) {
            continue;
        }
        names.set(optionHashHex(name), name);
        if (typeof option.optionHash === 'string' && option.optionHash) {
            names.set(option.optionHash.toLowerCase(), name);
        }
    }
    return names;
}

function readParked(store) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(SETTING) ?? '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function writeParked(store, entries) {
    try {
        store.setSetting(SETTING, JSON.stringify(entries.slice(-MAX_PARKED)));
        return true;
    } catch {
        return false;
    }
}

/**
 * Park the unresolved option hashes of one decrypted vote.
 * Fully resolved votes park nothing.
 *
 * @param {object} store - Bot store.
 * @param {object} input - Vote identity and hashes.
 * @param {object} input.pollKey - Poll creation key.
 * @param {object} [input.voteKey] - Poll update message key.
 * @param {Array} input.selectedOptions - Raw selected option hashes.
 * @param {number} [input.senderTimestampMs] - Voter timestamp.
 * @param {number} [input.now] - Clock override for tests.
 * @returns {object | undefined} Parked entry, or undefined when resolved/absent.
 */
export function parkPollVote(store, { pollKey, voteKey, selectedOptions, senderTimestampMs, now = Date.now() } = {}) {
    if (!store?.getSetting || !store?.setSetting || !pollKey?.id || !Array.isArray(selectedOptions)) {
        return undefined;
    }
    const hashes = selectedOptions.map(hashHexOf).filter((hash) => hash?.length === 64);
    if (!hashes.length) {
        return undefined;
    }
    const parent = store.getMessage?.(pollKey)
        ?? store.getMessage?.({ ...pollKey, fromMe: !(pollKey.fromMe === true) });
    const known = pollOptionNamesByHash(parent);
    const unresolved = hashes.filter((hash) => !known.has(hash));
    if (!unresolved.length) {
        return undefined;
    }
    const entry = {
        pollId: pollKey.id,
        chat: pollKey.remoteJid ?? voteKey?.remoteJid,
        voteId: voteKey?.id,
        voter: voteKey?.participant ?? voteKey?.remoteJid,
        unresolvedHashes: unresolved,
        resolvedNames: hashes.filter((hash) => known.has(hash)).map((hash) => known.get(hash)),
        senderTimestampMs: Number(senderTimestampMs) || undefined,
        parkedAt: now,
        state: 'parked',
    };
    const entries = readParked(store)
        .filter((item) => now - (item.parkedAt ?? 0) < MAX_AGE_MS)
        .filter((item) => !(item.voteId && item.voteId === entry.voteId && item.state === 'parked'));
    entries.push(entry);
    return writeParked(store, entries) ? entry : undefined;
}

/**
 * Recheck parked votes for one poll against its stored
 * options, WA Web's resolveParkedVotesForPresentOptions.
 * Votes older than the add-option message that supplied
 * the option are dropped, mirroring WA Web's timestamp
 * gate when that timestamp is known.
 *
 * @param {object} store - Bot store.
 * @param {object} pollKey - Poll creation key.
 * @param {object} [options]
 * @param {number} [options.addOptionAtMs] - Add-option message time.
 * @param {number} [options.now] - Clock override for tests.
 * @returns {object[]} Entries whose state changed.
 */
export function resolveParkedPollVotes(store, pollKey, { addOptionAtMs, now = Date.now() } = {}) {
    if (!store?.getSetting || !store?.setSetting || !pollKey?.id) {
        return [];
    }
    const parent = store.getMessage?.(pollKey)
        ?? store.getMessage?.({ ...pollKey, fromMe: !(pollKey.fromMe === true) });
    const known = pollOptionNamesByHash(parent);
    const changed = [];
    const entries = readParked(store).filter((item) => now - (item.parkedAt ?? 0) < MAX_AGE_MS);
    for (const entry of entries) {
        if (entry.state !== 'parked' || entry.pollId !== pollKey.id) {
            continue;
        }
        const stillUnresolved = entry.unresolvedHashes.filter((hash) => !known.has(hash));
        if (stillUnresolved.length === entry.unresolvedHashes.length) {
            continue;
        }
        const newlyResolved = entry.unresolvedHashes
            .filter((hash) => known.has(hash))
            .map((hash) => known.get(hash));
        entry.unresolvedHashes = stillUnresolved;
        entry.resolvedNames = [...(entry.resolvedNames ?? []), ...newlyResolved];
        if (addOptionAtMs && entry.senderTimestampMs && entry.senderTimestampMs < addOptionAtMs) {
            entry.state = 'dropped-before-add-option';
        } else if (!stillUnresolved.length) {
            entry.state = 'resolved';
        }
        entry.resolvedAt = now;
        changed.push(entry);
    }
    if (changed.length || entries.length !== readParked(store).length) {
        writeParked(store, entries);
    }
    return changed;
}

/**
 * Observe one messages.update payload: park unresolved
 * votes, never alter the update itself.
 *
 * @param {object} store - Bot store.
 * @param {unknown} payload - Raw messages.update payload.
 * @returns {object[]} Newly parked entries.
 */
export function observePollUpdates(store, payload) {
    if (!Array.isArray(payload)) {
        return [];
    }
    const parked = [];
    for (const item of payload) {
        for (const pollUpdate of item?.update?.pollUpdates ?? []) {
            const entry = parkPollVote(store, {
                pollKey: item.key,
                voteKey: pollUpdate.pollUpdateMessageKey,
                selectedOptions: pollUpdate.vote?.selectedOptions ?? [],
                senderTimestampMs: pollUpdate.senderTimestampMs,
            });
            if (entry) {
                parked.push(entry);
            }
        }
    }
    return parked;
}

/**
 * @param {object} store - Bot store.
 * @returns {object[]} All retained parked/resolved entries, newest last.
 */
export function listParkedPollVotes(store) {
    return readParked(store);
}
