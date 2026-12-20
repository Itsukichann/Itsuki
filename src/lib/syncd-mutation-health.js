/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Syncd mutation validation and LT-hash health, read-only.
 * WA Web's WAWebSyncdValidateMutations fatals on duplicate
 * patch versions in a collection and on the same index
 * appearing twice in one patch (snapshot duplicates are
 * logged, local mutations exempt), and requires every
 * decoded action to carry a value and a timestamp.
 * WAWebSyncdAntiTamperingLtHash recomputes the LT hash from
 * stored indexMac/valueMac pairs and compares it with the
 * cached collection hash. Baileys 7.2.4 already decrypts
 * and MAC-checks mutations (decodeSyncdMutations with
 * validateMacs, decodeSyncdSnapshot/decodeSyncdPatch for
 * snapshot/patch MACs, extractSyncdPatches for the wire
 * shape), so this module reuses those and adds only the
 * validation verdicts Baileys does not surface: structural
 * record checks before decrypt, duplicate indexMac and
 * patch-version detection, decoded/skipped accounting, and
 * the recomputed LT-hash fingerprint. The bot holds no
 * persistent LT-hash state of its own (Baileys keeps it in
 * creds), so health is measured on a fresh snapshot fetch
 * per collection, capture-only: nothing is applied, no
 * version or hash state is saved, and record values, index
 * plaintext, and MACs never leave this module.
 */

import { createHash } from 'node:crypto';

// Same five collections as syncd-snapshot-recovery.js; kept
// local so the pure validators load without Baileys.
export const SYNCD_COLLECTIONS = [
    'regular',
    'regular_low',
    'regular_high',
    'critical_block',
    'critical_unblock_low',
];

const OPERATION_SET = 0;
const OPERATION_REMOVE = 1;
const INDEX_MAC_LENGTH = 32;
const VALUE_MAC_LENGTH = 32;
const LT_HASH_LENGTH = 128;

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
 * Structural validation of raw syncd records/mutations
 * before any decrypt, mirroring the WA Web duplicate rules
 * at the layer the bot can see: index identity is the
 * indexMac (plaintext index stays encrypted), duplicates
 * are counted per operation like WA Web.
 *
 * @param {object[]} mutations - SyncdMutation or SyncdRecord list.
 * @param {object} [options]
 * @param {string} [options.kind] - 'patch' | 'snapshot' | 'local'.
 * @returns {object} Counts, issues, duplicate fingerprints.
 */
export function validateSyncdRecords(mutations, { kind = 'snapshot' } = {}) {
    const list = Array.isArray(mutations) ? mutations : [];
    const issues = [];
    const seen = { [OPERATION_SET]: new Map(), [OPERATION_REMOVE]: new Map() };
    const duplicates = [];
    const keyIds = new Set();
    let setCount = 0;
    let removeCount = 0;
    list.forEach((mutation, position) => {
        const operation = mutation?.operation ?? OPERATION_SET;
        const record = mutation?.record ?? mutation;
        if (operation === OPERATION_SET) {
            setCount += 1;
        } else if (operation === OPERATION_REMOVE) {
            removeCount += 1;
        } else {
            issues.push(`record[${position}] operation ${operation} tidak dikenal`);
        }
        const indexMac = bytesOf(record?.index?.blob);
        const valueBlob = bytesOf(record?.value?.blob);
        const keyId = bytesOf(record?.keyId?.id);
        if (!indexMac?.length) {
            issues.push(`record[${position}] index.blob kosong`);
        } else if (indexMac.length !== INDEX_MAC_LENGTH) {
            issues.push(`record[${position}] indexMac ${indexMac.length} byte, bukan ${INDEX_MAC_LENGTH}`);
        }
        if (!valueBlob?.length) {
            issues.push(`record[${position}] value.blob kosong`);
        } else if (valueBlob.length <= VALUE_MAC_LENGTH) {
            issues.push(`record[${position}] value.blob ${valueBlob.length} byte, tidak ada ciphertext di luar MAC`);
        }
        if (!keyId?.length) {
            issues.push(`record[${position}] keyId kosong`);
        } else {
            keyIds.add(fingerprintOf(keyId));
        }
        const bucket = seen[operation];
        if (bucket && indexMac?.length) {
            const id = indexMac.toString('base64');
            if (bucket.has(id)) {
                duplicates.push({
                    operation: operation === OPERATION_SET ? 'SET' : 'REMOVE',
                    indexMacFingerprint: fingerprintOf(indexMac),
                    firstAt: bucket.get(id),
                    againAt: position,
                });
            } else {
                bucket.set(id, position);
            }
        }
    });
    if (duplicates.length && kind === 'patch') {
        issues.push(`${duplicates.length} index sama muncul dua kali dalam satu patch (fatal di WA Web)`);
    } else if (duplicates.length && kind === 'snapshot') {
        issues.push(`${duplicates.length} index sama muncul dua kali dalam snapshot (dicatat WA Web, tidak fatal)`);
    }
    return {
        kind,
        records: list.length,
        setCount,
        removeCount,
        distinctKeyIds: keyIds.size,
        keyIdFingerprints: [...keyIds],
        duplicates,
        issues,
        valid: issues.length === 0,
    };
}

/**
 * Duplicate patch-version check, WA Web's
 * validateNoDuplicatePatchVersionInCollection.
 *
 * @param {object[]} patches - SyncdPatch list.
 * @returns {object} Versions seen and duplicates.
 */
export function validatePatchVersions(patches) {
    const versions = (patches ?? []).map((patch) => numberOf(patch?.version?.version));
    const seen = new Set();
    const duplicates = [];
    for (const version of versions) {
        if (version === undefined) {
            continue;
        }
        if (seen.has(version)) {
            duplicates.push(version);
        }
        seen.add(version);
    }
    return {
        versions,
        duplicates,
        missingVersion: versions.filter((version) => version === undefined).length,
        valid: duplicates.length === 0,
    };
}

/**
 * Decoded-action validation, WA Web's validateAndType:
 * every action needs a value and a timestamp.
 *
 * @param {object} syncAction - Decoded SyncActionData.
 * @returns {string[]} Issues, empty when valid.
 */
export function validateDecodedAction(syncAction) {
    const issues = [];
    if (!syncAction?.value || typeof syncAction.value !== 'object') {
        issues.push('action value hilang');
    }
    if (numberOf(syncAction?.value?.timestamp) === undefined) {
        issues.push('action timestamp hilang');
    }
    return issues;
}

async function fetchCollectionPage(suki, collection) {
    const reply = await suki.query({
        tag: 'iq',
        attrs: { to: 's.whatsapp.net', xmlns: 'w:sync:app:state', type: 'set' },
        content: [{
            tag: 'sync',
            attrs: {},
            content: [{
                tag: 'collection',
                attrs: { name: collection, version: '0', return_snapshot: 'true' },
            }],
        }],
    });
    const { extractSyncdPatches } = await import('@whiskeysockets/baileys');
    let host;
    try {
        host = typeof suki.getMediaHost === 'function' ? suki.getMediaHost() : undefined;
    } catch {
        host = undefined;
    }
    const pages = await extractSyncdPatches(reply, {}, host);
    return pages?.[collection];
}

/**
 * LT-hash health of one collection from a fresh snapshot
 * fetch, capture-only. Baileys decodeSyncdSnapshot verifies
 * the snapshot MAC over the recomputed LT hash and warns
 * (never throws) on mismatch; that warning is the verdict.
 * Patches riding along are MAC-checked with
 * decodeSyncdPatch against the snapshot state.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} collection - Syncd collection name.
 * @returns {Promise<object>} Health report, metadata only.
 */
export async function checkSyncdCollectionHealth(suki, collection) {
    const page = await fetchCollectionPage(suki, collection);
    if (!page) {
        return { collection, absent: true };
    }
    const baileys = await import('@whiskeysockets/baileys');
    const getKey = async (id) => {
        const keys = await suki.authState.keys.get('app-state-sync-key', [id]);
        return keys?.[id];
    };
    const snapshot = page.snapshot;
    const records = snapshot?.records ?? [];
    const structural = validateSyncdRecords(records, { kind: 'snapshot' });
    const patchVersions = validatePatchVersions(page.patches ?? []);
    const actions = new Map();
    const actionIssues = [];
    let decoded = 0;
    let newestTimestamp = 0;
    const onMutation = ({ syncAction, index }) => {
        decoded += 1;
        const name = Array.isArray(index) ? String(index[0] ?? '?') : '?';
        actions.set(name, (actions.get(name) ?? 0) + 1);
        actionIssues.push(...validateDecodedAction(syncAction));
        const timestamp = numberOf(syncAction?.value?.timestamp) ?? 0;
        if (timestamp > newestTimestamp) {
            newestTimestamp = timestamp;
        }
    };
    const warnings = [];
    const captureLogger = {
        warn: (fields, message) => warnings.push(String(message ?? fields?.msg ?? 'warn')),
        info: () => {},
        debug: () => {},
        trace: () => {},
        error: () => {},
        child: () => captureLogger,
    };
    let state;
    let missingKey = false;
    try {
        if (snapshot) {
            const result = await baileys.decodeSyncdSnapshot(
                collection,
                snapshot,
                getKey,
                undefined,
                true,
                captureLogger,
            );
            state = result.state;
            for (const mutation of Object.values(result.mutationMap ?? {})) {
                onMutation(mutation);
            }
        } else {
            state = baileys.newLTHashState();
        }
    } catch (error) {
        missingKey = baileys.isMissingKeyError?.(error) === true
            || /failed to find key/.test(error?.message ?? '');
        if (!missingKey) {
            return {
                collection,
                structural,
                patchVersions,
                error: error?.message ?? String(error),
            };
        }
    }
    const patchReports = [];
    if (state && !missingKey) {
        for (const patch of page.patches ?? []) {
            const patchStructural = validateSyncdRecords(patch.mutations ?? [], { kind: 'patch' });
            let patchDecoded = 0;
            let patchError;
            try {
                const result = await baileys.decodeSyncdPatch(
                    patch,
                    collection,
                    state,
                    getKey,
                    () => {
                        patchDecoded += 1;
                    },
                    true,
                );
                state = { ...result, version: numberOf(patch.version?.version) ?? state.version };
            } catch (error) {
                patchError = error?.message ?? String(error);
            }
            patchReports.push({
                version: numberOf(patch.version?.version),
                records: patchStructural.records,
                duplicates: patchStructural.duplicates.length,
                decoded: patchDecoded,
                error: patchError,
            });
        }
    }
    const ltHash = state?.hash ? Buffer.from(state.hash) : undefined;
    return {
        collection,
        absent: false,
        hasSnapshot: !!snapshot,
        snapshotVersion: numberOf(snapshot?.version?.version),
        structural,
        patchVersions,
        patches: patchReports,
        hasMorePatches: !!page.hasMorePatches,
        decoded,
        skipped: Math.max(0, records.length - decoded),
        actionIssues: actionIssues.slice(0, 10),
        actionIssueCount: actionIssues.length,
        actions: [...actions.entries()].sort((a, b) => b[1] - a[1]),
        newestTimestamp: newestTimestamp || undefined,
        ltHashBytes: ltHash?.length ?? 0,
        ltHashFingerprint: ltHash?.length ? fingerprintOf(ltHash) : undefined,
        ltHashLengthOk: ltHash?.length === LT_HASH_LENGTH,
        snapshotMacVerdict: missingKey
            ? 'kunci hilang, MAC tidak bisa diverifikasi'
            : warnings.some((warning) => /LTHash verification failed/i.test(warning))
                ? 'TIDAK cocok (LT hash hasil hitung ulang beda dari snapshot MAC)'
                : snapshot
                    ? 'cocok'
                    : 'tidak ada snapshot',
        missingKey,
        warnings,
    };
}

/**
 * @param {object} suki - Baileys socket.
 * @param {string[]} [collections] - Default all five.
 * @returns {Promise<object[]>} One health report per collection.
 */
export async function checkSyncdHealth(suki, collections = SYNCD_COLLECTIONS) {
    const reports = [];
    for (const collection of collections) {
        try {
            reports.push(await checkSyncdCollectionHealth(suki, collection));
        } catch (error) {
            reports.push({ collection, error: error?.message ?? String(error) });
        }
    }
    return reports;
}
