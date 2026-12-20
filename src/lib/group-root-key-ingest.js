/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash, randomBytes } from 'node:crypto';

/**
 * Safe group root key share ingest: metadata only. Shares
 * are validated with WAWebParseGroupRootKeyProtocolMsg rules
 * (numeric-string keyId up to 4294967295, 32-byte key, first
 * entry per keyId wins, at most 512 entries scanned and 366
 * retained) and recorded per group as keyId, short SHA-256
 * fingerprint, createdTimestampMs, sender, and seen counts.
 * Raw key bytes are never stored, logged, or replied, no
 * request (42) is answered, no fingerprint (43) is verified,
 * and nothing is sent. The group_enc_key AB props are read
 * for reporting by the command only; ingest does not depend
 * on them and claims no feature is enabled when they are
 * absent. The protococktail proto the bot ships carries the
 * share payload fields, so a payload can survive decoding.
 */

const SETTING = 'group-root-key-ingest';
const ROOT_KEY_BYTES = 32;
const MAX_KEY_ID = 4294967295;
const MAX_SCANNED_ENTRIES = 512;
const MAX_RETAINED_KEYS = 366;
const MAX_GROUPS = 100;

function parseKeyId(value) {
    if (typeof value === 'number') {
        return Number.isInteger(value) && value >= 0 && value <= MAX_KEY_ID
            ? value
            : undefined;
    }
    if (typeof value !== 'string' || !/^\d{1,10}$/.test(value)) {
        return undefined;
    }
    const parsed = Number(value);
    return parsed <= MAX_KEY_ID ? parsed : undefined;
}

function bytesOf(value) {
    if (value instanceof Uint8Array) {
        return value;
    }
    if (typeof value === 'string' && value.length > 0) {
        return Buffer.from(value, 'base64');
    }
    if (value && typeof value === 'object' && value.type === 'Buffer'
        && Array.isArray(value.data)) {
        return Buffer.from(value.data);
    }
    return undefined;
}

function fingerprintOf(bytes) {
    return createHash('sha256').update(bytes).digest('hex').slice(0, 16);
}

const ALLOWED_TOP_LEVEL_FIELDS = new Set([
    '$$unknownFieldCount',
    'groupRootKeyShare',
    'messageContextInfo',
    'protocolMessage',
]);

function shareOf(message) {
    const content = message?.message;
    if (!content || typeof content !== 'object') {
        return undefined;
    }
    const hasForeignField = Object.entries(content).some(
        ([name, value]) => value != null && !ALLOWED_TOP_LEVEL_FIELDS.has(name),
    );
    if (hasForeignField) {
        return undefined;
    }
    const protocol = content.protocolMessage;
    if (protocol != null) {
        return Number(protocol.type) === 44 ? protocol.groupRootKeyShare : undefined;
    }
    return content.groupRootKeyShare ?? undefined;
}

/**
 * Validate one share payload into metadata entries.
 * WAWebParseGroupRootKeyProtocolMsg keeps the first valid
 * entry separately, then at most 365 more, preferring
 * outstanding-needed keyIds and otherwise the highest
 * keyIds. The bot has no outstanding set, so the highest
 * keyIds win here; the first entry is always retained.
 *
 * @param {object} share - groupRootKeyShare payload.
 * @returns {{entries: object[], invalidEntries: number, duplicateEntries: number, droppedEntries: number, scannedEntries: number}} Metadata only.
 */
export function validateGroupRootKeyShare(share) {
    const keys = Array.isArray(share?.keys) ? share.keys.slice(0, MAX_SCANNED_ENTRIES) : [];
    const entries = [];
    const seen = new Set();
    let invalidEntries = 0;
    let duplicateEntries = 0;
    for (const entry of keys) {
        const keyId = parseKeyId(entry?.keyId);
        const rootKey = bytesOf(entry?.groupRootKey);
        if (keyId === undefined || rootKey?.byteLength !== ROOT_KEY_BYTES) {
            invalidEntries += 1;
            continue;
        }
        if (seen.has(keyId)) {
            duplicateEntries += 1;
            continue;
        }
        seen.add(keyId);
        const created = Number(entry?.createdTimestampMs);
        entries.push({
            keyId,
            fingerprint: fingerprintOf(rootKey),
            isFirstEntry: entries.length === 0,
            ...(Number.isFinite(created) && entry?.createdTimestampMs != null
                ? { createdTimestampMs: created }
                : {}),
        });
    }
    let retained = entries;
    if (entries.length > MAX_RETAINED_KEYS) {
        const rest = entries.slice(1);
        const keptIds = new Set(
            [...rest]
                .sort((a, b) => b.keyId - a.keyId)
                .slice(0, MAX_RETAINED_KEYS - 1)
                .map((entry) => entry.keyId),
        );
        retained = [entries[0], ...rest.filter((entry) => keptIds.has(entry.keyId))];
    }
    return {
        entries: retained,
        invalidEntries,
        duplicateEntries,
        droppedEntries: entries.length - retained.length,
        scannedEntries: keys.length,
    };
}

function readLedger(store) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(SETTING) ?? '{}');
        return parsed && typeof parsed === 'object' && parsed.groups
            && typeof parsed.groups === 'object'
            ? parsed
            : { groups: {} };
    } catch {
        return { groups: {} };
    }
}

/**
 * Ingest one incoming share message as metadata. Returns
 * undefined for non-share messages and shares whose payload
 * did not survive decoding; those stay observation-only.
 *
 * @param {object} store - Bot store facade.
 * @param {object} message - Full WAMessage.
 * @returns {object | undefined} Ingest summary, metadata only.
 */
export function ingestGroupRootKeyShare(store, message) {
    const share = shareOf(message);
    const chat = message?.key?.remoteJid;
    if (share == null || typeof chat !== 'string' || !chat.endsWith('@g.us')) {
        return undefined;
    }
    const validated = validateGroupRootKeyShare(share);
    const ledger = readLedger(store);
    const now = Date.now();
    const group = ledger.groups[chat] ?? {
        keys: {},
        shares: 0,
        invalidEntries: 0,
        duplicateEntries: 0,
        conflicts: 0,
        updatedAt: now,
    };
    let newKeys = 0;
    let conflicts = 0;
    for (const entry of validated.entries) {
        const existing = group.keys[entry.keyId];
        if (!existing) {
            group.keys[entry.keyId] = {
                fingerprint: entry.fingerprint,
                ...(entry.createdTimestampMs !== undefined
                    ? { createdTimestampMs: entry.createdTimestampMs }
                    : {}),
                firstSeenAt: now,
                lastSeenAt: now,
                seenCount: 1,
                seenAsFirstEntryCount: entry.isFirstEntry ? 1 : 0,
                lastSender: message.key.participant ?? chat,
                conflicts: 0,
            };
            newKeys += 1;
            continue;
        }
        existing.lastSeenAt = now;
        existing.seenCount += 1;
        existing.seenAsFirstEntryCount = (existing.seenAsFirstEntryCount ?? 0)
            + (entry.isFirstEntry ? 1 : 0);
        existing.lastSender = message.key.participant ?? chat;
        if (existing.fingerprint !== entry.fingerprint) {
            existing.conflicts += 1;
            conflicts += 1;
        }
    }
    const keyIds = Object.keys(group.keys)
        .map(Number)
        .sort((a, b) => a - b);
    for (const keyId of keyIds.slice(0, Math.max(0, keyIds.length - MAX_RETAINED_KEYS))) {
        delete group.keys[keyId];
    }
    group.shares += 1;
    group.invalidEntries += validated.invalidEntries;
    group.duplicateEntries += validated.duplicateEntries;
    group.conflicts += conflicts;
    group.updatedAt = now;
    ledger.groups[chat] = group;
    const groups = Object.entries(ledger.groups)
        .sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0))
        .slice(0, MAX_GROUPS);
    ledger.groups = Object.fromEntries(groups);
    try {
        store?.setSetting?.(SETTING, JSON.stringify(ledger));
    } catch {
        return undefined;
    }
    return {
        chat,
        scannedEntries: validated.scannedEntries,
        validEntries: validated.entries.length,
        invalidEntries: validated.invalidEntries,
        duplicateEntries: validated.duplicateEntries,
        droppedEntries: validated.droppedEntries,
        firstEntryKeyId: validated.entries[0]?.keyId ?? null,
        newKeys,
        conflicts,
        storedKeys: Object.keys(group.keys).length,
    };
}

/**
 * Ingested share metadata, newest group first.
 *
 * @param {object} store - Bot store facade.
 * @param {string} [groupJid] - Limit to one group.
 * @returns {object[]} Per-group summaries with key metadata.
 */
export function listGroupRootKeyIngest(store, groupJid) {
    const ledger = readLedger(store);
    return Object.entries(ledger.groups)
        .filter(([chat]) => !groupJid || chat === groupJid)
        .sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0))
        .map(([chat, group]) => ({
            chat,
            shares: group.shares ?? 0,
            invalidEntries: group.invalidEntries ?? 0,
            duplicateEntries: group.duplicateEntries ?? 0,
            conflicts: group.conflicts ?? 0,
            updatedAt: group.updatedAt,
            keys: Object.entries(group.keys ?? {})
                .map(([keyId, entry]) => ({ keyId: Number(keyId), ...entry }))
                .sort((a, b) => a.keyId - b.keyId),
        }));
}

/**
 * Drop ingested metadata for one group.
 *
 * @param {object} store - Bot store facade.
 * @param {string} groupJid - Group JID.
 * @returns {boolean} True when a group entry was removed.
 */
export function forgetGroupRootKeyIngest(store, groupJid) {
    const ledger = readLedger(store);
    if (!ledger.groups[groupJid]) {
        return false;
    }
    delete ledger.groups[groupJid];
    try {
        store?.setSetting?.(SETTING, JSON.stringify(ledger));
        return true;
    } catch {
        return false;
    }
}

/**
 * Local mock only: synthetic share bytes in an in-memory
 * store; nothing is answered or sent.
 *
 * @returns {object} Check verdicts.
 */
export function groupRootKeyIngestMockSelfTest() {
    const settings = new Map();
    const store = {
        getSetting: (name) => settings.get(name) ?? null,
        setSetting: (name, value) => settings.set(name, value),
    };
    const keyA = randomBytes(ROOT_KEY_BYTES);
    const message = (keys) => ({
        key: {
            remoteJid: '123@g.us',
            participant: '456@s.whatsapp.net',
            id: 'MOCK',
            fromMe: false,
        },
        message: {
            protocolMessage: { type: 44, groupRootKeyShare: { keys } },
        },
    });
    const first = ingestGroupRootKeyShare(store, message([
        { keyId: '7', groupRootKey: keyA, createdTimestampMs: 1700000000000 },
        { keyId: '7', groupRootKey: randomBytes(ROOT_KEY_BYTES) },
        { keyId: '8', groupRootKey: randomBytes(16) },
        { keyId: 'bukan-angka', groupRootKey: randomBytes(ROOT_KEY_BYTES) },
    ]));
    const conflict = ingestGroupRootKeyShare(store, message([
        { keyId: '7', groupRootKey: randomBytes(ROOT_KEY_BYTES) },
    ]));
    const request = ingestGroupRootKeyShare(store, {
        key: { remoteJid: '123@g.us', id: 'MOCK2' },
        message: { protocolMessage: { type: 42, groupRootKeyRequest: { keyId: '7' } } },
    });
    const capped = validateGroupRootKeyShare({
        keys: Array.from({ length: 400 }, (_, index) => ({
            keyId: String(index),
            groupRootKey: randomBytes(ROOT_KEY_BYTES),
        })),
    });
    const stored = settings.get(SETTING) ?? '';
    const listed = listGroupRootKeyIngest(store, '123@g.us');
    return {
        validEntryIngested: first?.validEntries === 1 && first?.newKeys === 1,
        duplicateDropped: first?.duplicateEntries === 1,
        invalidDropped: first?.invalidEntries === 2,
        conflictCounted: conflict?.conflicts === 1,
        firstEntryTracked: first?.firstEntryKeyId === 7
            && listed[0]?.keys[0]?.seenAsFirstEntryCount === 2,
        capKeepsFirstAndHighest: capped.entries.length === MAX_RETAINED_KEYS
            && capped.entries[0]?.keyId === 0
            && capped.entries.some((entry) => entry.keyId === 399)
            && !capped.entries.some((entry) => entry.keyId === 1)
            && capped.droppedEntries === 400 - MAX_RETAINED_KEYS,
        requestNotAnswered: request === undefined,
        noRawKeyStored: !stored.includes(keyA.toString('base64'))
            && !stored.includes(keyA.toString('hex')),
        ledgerListed: listed.length === 1 && listed[0].keys[0]?.keyId === 7,
    };
}
