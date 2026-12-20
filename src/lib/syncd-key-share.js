/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Passive validation of incoming app-state sync key shares.
 * Baileys 7.2.4 process-message handles protocolMessage type
 * APP_STATE_SYNC_KEY_SHARE (6) itself: it stores every
 * appStateSyncKeyShare.keys[] entry under
 * Buffer.from(keyId.keyId).toString('base64'), emits
 * creds.update with the last key id as myAppStateKeyId, and
 * blocked collections re-sync once the key lands. It does
 * not validate the share first, so a malformed or spoofed
 * share is stored (or throws) with no record of what was
 * wrong. The observer only classifies and records metadata;
 * the keys.set guard below adds WA Web's no-overwrite rule
 * (same keyId, different keyData is rejected, existing key
 * kept) without touching new or identical keys, so Baileys'
 * store-and-resync path runs as before for valid shares.
 * Key bytes are never logged or recorded. The proto shape checked here
 * is Message.AppStateSyncKey { keyId: { keyId: bytes },
 * keyData: { keyData: bytes, fingerprint: { rawId,
 * currentIndex, deviceIndexes }, timestamp } }; the sync key
 * itself is 32 bytes, the size expandAppStateKeys consumes.
 */

import { createHash, timingSafeEqual } from 'node:crypto';

const SETTING = 'syncd-key-share-observations';
const MISMATCH_SETTING = 'syncd-key-share-mismatches';
const MAX_ENTRIES = 100;
const KEY_SHARE_TYPE = 6;
const SYNC_KEY_LENGTH = 32;

function bytesOf(value) {
    if (!value) {
        return undefined;
    }
    if (value instanceof Uint8Array) {
        return Buffer.from(value);
    }
    if (typeof value === 'string') {
        return Buffer.from(value, 'base64');
    }
    if (Array.isArray(value.data)) {
        return Buffer.from(value.data);
    }
    return undefined;
}

function numberOf(value) {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    if (value && typeof value.toNumber === 'function') {
        const number = value.toNumber();
        return Number.isFinite(number) ? number : undefined;
    }
    return undefined;
}

function fingerprintOf(bytes) {
    return createHash('sha256').update(bytes).digest('hex').slice(0, 12);
}

/**
 * @param {object} message - Raw WAMessage.
 * @returns {object | undefined} Validation verdict, metadata only; undefined when the message carries no key share.
 */
export function validateSyncdKeyShare(message) {
    const protocol = message?.message?.protocolMessage;
    if (!protocol || typeof protocol !== 'object') {
        return undefined;
    }
    const share = protocol.appStateSyncKeyShare;
    if (numberOf(protocol.type) !== KEY_SHARE_TYPE && !share) {
        return undefined;
    }
    const issues = [];
    const warnings = [];
    if (numberOf(protocol.type) !== KEY_SHARE_TYPE) {
        issues.push(`type bukan APP_STATE_SYNC_KEY_SHARE (${numberOf(protocol.type) ?? 'kosong'})`);
    }
    if (message.key?.fromMe !== true) {
        issues.push('bukan dari perangkat sendiri (fromMe false)');
    }
    const keys = Array.isArray(share?.keys) ? share.keys : undefined;
    if (!keys || keys.length === 0) {
        issues.push('appStateSyncKeyShare.keys kosong');
    }
    const seen = new Set();
    const entries = (keys ?? []).map((entry, index) => {
        const keyId = bytesOf(entry?.keyId?.keyId);
        const keyData = bytesOf(entry?.keyData?.keyData);
        if (!keyId?.length) {
            issues.push(`keys[${index}].keyId.keyId kosong`);
        } else if (seen.has(keyId.toString('base64'))) {
            issues.push(`keys[${index}] keyId duplikat dalam satu share`);
        } else {
            seen.add(keyId.toString('base64'));
        }
        if (!keyData?.length) {
            issues.push(`keys[${index}].keyData.keyData kosong`);
        } else if (keyData.length !== SYNC_KEY_LENGTH) {
            issues.push(`keys[${index}] keyData ${keyData.length} byte, bukan ${SYNC_KEY_LENGTH}`);
        }
        const fingerprint = entry?.keyData?.fingerprint;
        if (!fingerprint || typeof fingerprint !== 'object') {
            warnings.push(`keys[${index}] tanpa fingerprint`);
        }
        const timestamp = numberOf(entry?.keyData?.timestamp);
        if (timestamp === undefined) {
            warnings.push(`keys[${index}] tanpa timestamp`);
        }
        return {
            keyIdFingerprint: keyId?.length ? fingerprintOf(keyId) : undefined,
            keyIdLength: keyId?.length ?? 0,
            keyDataFingerprint: keyData?.length ? fingerprintOf(keyData) : undefined,
            keyDataLength: keyData?.length ?? 0,
            hasFingerprint: !!fingerprint && typeof fingerprint === 'object',
            rawId: numberOf(fingerprint?.rawId),
            currentIndex: numberOf(fingerprint?.currentIndex),
            deviceIndexCount: Array.isArray(fingerprint?.deviceIndexes)
                ? fingerprint.deviceIndexes.length
                : undefined,
            timestamp,
        };
    });
    return {
        valid: issues.length === 0,
        issues,
        warnings,
        keyCount: entries.length,
        keys: entries,
    };
}

/**
 * @param {object} store - Bot store.
 * @param {object} message - Raw WAMessage.
 * @param {object} verdict - From validateSyncdKeyShare.
 * @returns {boolean} True when newly recorded.
 */
export function recordSyncdKeyShare(store, message, verdict) {
    if (!store?.getSetting || !store?.setSetting) {
        return false;
    }
    const key = message?.key ?? {};
    const dedupe = `${key.remoteJid ?? ''}\n${key.id ?? ''}`;
    let entries = [];
    try {
        entries = JSON.parse(store.getSetting(SETTING) || '[]');
    } catch {
        entries = [];
    }
    if (!Array.isArray(entries) || entries.some((entry) => entry.dedupe === dedupe)) {
        return false;
    }
    entries.push({
        dedupe,
        at: Date.now(),
        chat: key.remoteJid,
        fromMe: !!key.fromMe,
        ...verdict,
    });
    store.setSetting(SETTING, JSON.stringify(entries.slice(-MAX_ENTRIES)));
    return true;
}

/**
 * @param {object} store - Bot store.
 * @param {number} [limit] - Newest entries to return.
 * @returns {object[]} Observations, newest first.
 */
export function listSyncdKeyShares(store, limit = 20) {
    try {
        const entries = JSON.parse(store?.getSetting?.(SETTING) || '[]');
        return Array.isArray(entries) ? entries.slice(-limit).reverse() : [];
    } catch {
        return [];
    }
}

/**
 * Classify one incoming app-state-sync-key store write
 * against the stored entry, WA Web's
 * WAWebSyncdHandleKeyShare rule: an existing keyId is never
 * overwritten, and a share whose keyData differs from the
 * stored bytes is a mismatch (logged, existing kept).
 * Baileys 7.2.4 process-message instead sets every shared
 * key unconditionally, so the guard sits at the keys.set
 * layer, the one layer every key-share write passes.
 *
 * @param {object | null | undefined} existing - Stored AppStateSyncKeyData.
 * @param {object | null | undefined} incoming - Incoming AppStateSyncKeyData; null deletes.
 * @returns {object} {action: 'store'|'keep'|'reject'|'delete', reason, fingerprints}.
 */
export function classifySyncdKeyWrite(existing, incoming) {
    if (incoming == null) {
        return { action: 'delete', reason: 'penghapusan eksplisit diteruskan' };
    }
    const incomingData = bytesOf(incoming.keyData);
    const existingData = bytesOf(existing?.keyData);
    const verdict = {
        incomingFingerprint: incomingData?.length ? fingerprintOf(incomingData) : undefined,
        existingFingerprint: existingData?.length ? fingerprintOf(existingData) : undefined,
        incomingLength: incomingData?.length ?? 0,
        existingLength: existingData?.length ?? 0,
        timestampMismatch: numberOf(existing?.timestamp) !== numberOf(incoming.timestamp),
        fingerprintMismatch: numberOf(existing?.fingerprint?.rawId) !== numberOf(incoming.fingerprint?.rawId)
            || numberOf(existing?.fingerprint?.currentIndex) !== numberOf(incoming.fingerprint?.currentIndex),
    };
    if (!incomingData || incomingData.length !== SYNC_KEY_LENGTH) {
        return { ...verdict, action: 'reject', reason: `keyData ${verdict.incomingLength} byte, bukan ${SYNC_KEY_LENGTH}` };
    }
    if (!existingData?.length) {
        return { ...verdict, action: 'store', reason: 'keyId baru' };
    }
    if (existingData.length === incomingData.length && timingSafeEqual(existingData, incomingData)) {
        return { ...verdict, action: 'keep', reason: 'keyData identik, share ulang' };
    }
    return { ...verdict, action: 'reject', reason: 'keyId sama, keyData berbeda; kunci lama dipertahankan' };
}

function readJsonSetting(store, key) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(key) || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

/**
 * @param {object} store - Bot store.
 * @param {object} mismatch - Metadata only, never key bytes.
 * @returns {boolean} True when recorded.
 */
export function recordSyncdKeyMismatch(store, mismatch) {
    if (!store?.getSetting || !store?.setSetting) {
        return false;
    }
    try {
        const entries = readJsonSetting(store, MISMATCH_SETTING);
        entries.push({ at: Date.now(), ...mismatch });
        store.setSetting(MISMATCH_SETTING, JSON.stringify(entries.slice(-MAX_ENTRIES)));
        return true;
    } catch {
        return false;
    }
}

/**
 * @param {object} store - Bot store.
 * @param {number} [limit] - Newest entries to return.
 * @returns {object[]} Rejected key writes, newest first.
 */
export function listSyncdKeyMismatches(store, limit = 20) {
    return readJsonSetting(store, MISMATCH_SETTING).slice(-limit).reverse();
}

/**
 * Wrap a Signal key store so app-state-sync-key writes can
 * never overwrite a stored key with different bytes.
 * Identical re-shares and new keyIds pass through (a
 * re-share still refreshes fingerprint/timestamp metadata
 * only when the bytes match), mismatches and malformed
 * keyData are dropped from the write and recorded as
 * metadata. Other key types pass untouched. The bot store
 * opens after the auth store, so attachStore flushes any
 * mismatches buffered before it existed.
 *
 * @param {object} [options]
 * @param {import('pino').Logger} [options.logger]
 * @param {boolean} [options.enabled] - Default true; false passes writes through.
 * @returns {object} Wrapper plus attachStore and counters.
 */
export function createSyncdKeyShareGuard({ logger, enabled = true } = {}) {
    const log = logger?.child?.({ module: 'syncd-key-share-guard' }) ?? logger;
    let store;
    const buffered = [];
    let rejected = 0;
    let kept = 0;

    function note(mismatch) {
        rejected += 1;
        log?.warn({ module: 'syncd-key-share-guard', ...mismatch },
            'syncd key share ditolak: keyId sama, keyData berbeda');
        if (!recordSyncdKeyMismatch(store, mismatch)) {
            buffered.push(mismatch);
            if (buffered.length > MAX_ENTRIES) {
                buffered.shift();
            }
        }
    }

    return {
        attachStore(botStore) {
            store = botStore;
            for (const mismatch of buffered.splice(0)) {
                recordSyncdKeyMismatch(store, mismatch);
            }
        },
        stats: () => ({ rejected, kept, buffered: buffered.length }),
        wrapKeys(keys) {
            return {
                ...keys,
                async set(data) {
                    const incoming = data?.['app-state-sync-key'];
                    if (!enabled || !incoming || typeof incoming !== 'object') {
                        return keys.set(data);
                    }
                    const ids = Object.keys(incoming);
                    const existing = await keys.get('app-state-sync-key', ids).catch(() => ({}));
                    const accepted = {};
                    for (const id of ids) {
                        const verdict = classifySyncdKeyWrite(existing?.[id], incoming[id]);
                        if (verdict.action === 'reject') {
                            note({
                                keyIdFingerprint: fingerprintOf(Buffer.from(id, 'base64')),
                                ...verdict,
                            });
                            continue;
                        }
                        if (verdict.action === 'keep') {
                            kept += 1;
                        }
                        accepted[id] = incoming[id];
                    }
                    if (Object.keys(accepted).length === 0) {
                        const rest = { ...data };
                        delete rest['app-state-sync-key'];
                        return Object.keys(rest).length ? keys.set(rest) : undefined;
                    }
                    return keys.set({ ...data, 'app-state-sync-key': accepted });
                },
            };
        },
    };
}
