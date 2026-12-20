/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Syncd structural validation, observe only, beyond the
 * duplicate/MAC health .syncdhealth already reports.
 * WA Web's WAWebSyncdValidateMutations additionally:
 * logs duplicate pairs with same-timestamp/same-keyId
 * diagnostics, only names duplicate actions from a
 * known-action allowlist (others log as not specified),
 * and fatals on a decoded action with a missing value
 * or a timestamp that does not fit a safe integer.
 * Baileys 7.2.4 decodeSyncdMutations silently skips
 * undecryptable records and surfaces none of this.
 *
 * Added here on captured data only: cross-operation
 * same-indexMac pairs (WA Web checks per operation, so
 * a SET+REMOVE pair is legal there and only classified
 * here), patch version sequence against the snapshot
 * version (gaps, regressions, non-integer versions),
 * decoded timestamp sanity, known-action classification,
 * and duplicate-pair diagnostics. Nothing is applied,
 * dropped, or fataled on; values and MACs never leave
 * as anything but short fingerprints.
 */

import { createHash } from 'node:crypto';

import { captureSyncdCollection } from './syncd-capture-observe.js';
import { validatePatchVersions, validateSyncdRecords } from './syncd-mutation-health.js';

export const KNOWN_SYNCD_ACTIONS = new Set([
    'deviceAgent', 'android_unsupported_actions', 'archive',
    'bot_welcome_request', 'chatAssignment', 'chatAssignmentOpenedStatus',
    'chatLockSettings', 'clearChat', 'contact', 'custom_payment_methods',
    'deleteChat', 'deleteMessageForMe', 'device_capabilities',
    'setting_disableLinkPreviews', 'external_web_beta', 'favoriteSticker',
    'label_edit', 'label_jid', 'label_reordering', 'setting_locale',
    'lock', 'markChatAsRead', 'marketingMessage',
    'marketingMessageBroadcast', 'mute', 'nux', 'payment_info',
    'pin_v1', 'pin', 'pnForLidChat', 'primary_feature', 'primary_version',
    'quick_reply', 'removeRecentSticker', 'sentinel', 'setting_pushName',
    'shareOwnPn', 'star', 'status_privacy', 'subscription', 'time_format',
    'setting_unarchiveChats', 'userStatusMute', 'favorites', 'note_edit',
]);

const OPERATION_SET = 0;
const OPERATION_REMOVE = 1;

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
    const number = value?.toNumber?.();
    return Number.isFinite(number) ? number : undefined;
}

function fingerprint(bytes) {
    return createHash('sha256').update(bytes).digest('hex').slice(0, 12);
}

/**
 * Cross-operation and duplicate-pair diagnostics over
 * raw mutations/records.
 *
 * @param {object[]} mutations - SyncdMutation or SyncdRecord list.
 * @returns {object} Pair classifications with fingerprints only.
 */
export function classifyMutationPairs(mutations) {
    const byIndexMac = new Map();
    (mutations ?? []).forEach((mutation, position) => {
        const record = mutation?.record ?? mutation;
        const indexMac = bytesOf(record?.index?.blob);
        if (!indexMac?.length) {
            return;
        }
        const id = indexMac.toString('base64');
        const entry = byIndexMac.get(id) ?? { indexMac, positions: [] };
        entry.positions.push({
            position,
            operation: mutation?.operation ?? OPERATION_SET,
            keyId: bytesOf(record?.keyId?.id)?.toString('base64'),
        });
        byIndexMac.set(id, entry);
    });
    const sameOperation = [];
    const crossOperation = [];
    for (const entry of byIndexMac.values()) {
        if (entry.positions.length < 2) {
            continue;
        }
        const operations = new Set(entry.positions.map((item) => item.operation));
        const summary = {
            indexMacFingerprint: fingerprint(entry.indexMac),
            positions: entry.positions.map((item) => item.position),
            operations: [...operations].map((operation) => (operation === OPERATION_REMOVE ? 'REMOVE' : 'SET')),
            sameKeyId: new Set(entry.positions.map((item) => item.keyId)).size === 1,
        };
        if (operations.size > 1) {
            crossOperation.push(summary);
        } else {
            sameOperation.push(summary);
        }
    }
    return { sameOperation, crossOperation };
}

/**
 * Patch version sequence against the snapshot version.
 *
 * @param {number | undefined} snapshotVersion - Snapshot version, if any.
 * @param {object[]} patches - SyncdPatch list.
 * @returns {object} Sequence verdicts.
 */
export function classifyPatchSequence(snapshotVersion, patches) {
    const versions = (patches ?? []).map((patch) => numberOf(patch?.version?.version));
    const issues = [];
    let previous = snapshotVersion;
    versions.forEach((version, index) => {
        if (version === undefined || !Number.isSafeInteger(version)) {
            issues.push(`patch[${index}] versi bukan integer aman`);
            return;
        }
        if (previous !== undefined && version <= previous) {
            issues.push(`patch[${index}] versi ${version} tidak naik dari ${previous}`);
        } else if (previous !== undefined && version > previous + 1) {
            issues.push(`patch[${index}] versi ${version} melompat dari ${previous} (gap ${version - previous - 1})`);
        }
        previous = version;
    });
    return { snapshotVersion, versions, issues, monotonic: issues.length === 0 };
}

/**
 * Decoded-action structural classification: known-action
 * allowlist, value/timestamp presence, timestamp sanity.
 *
 * @param {object[]} mutations - Decoded {index, syncAction} list.
 * @param {number} [nowSeconds] - Clock override for tests.
 * @returns {object} Counts and issue samples; no values.
 */
export function classifyDecodedActions(mutations, nowSeconds = Math.floor(Date.now() / 1000)) {
    const result = {
        decoded: (mutations ?? []).length,
        knownActions: {},
        unknownActions: {},
        missingValue: 0,
        missingTimestamp: 0,
        unsafeTimestamp: 0,
        futureTimestamp: 0,
        zeroTimestamp: 0,
    };
    for (const mutation of mutations ?? []) {
        const name = Array.isArray(mutation?.index) ? String(mutation.index[0] ?? '?') : '?';
        const bucket = KNOWN_SYNCD_ACTIONS.has(name) ? result.knownActions : result.unknownActions;
        bucket[name] = (bucket[name] ?? 0) + 1;
        const value = mutation?.syncAction?.value;
        if (!value || typeof value !== 'object') {
            result.missingValue += 1;
            continue;
        }
        const timestamp = numberOf(value.timestamp);
        if (timestamp === undefined) {
            result.missingTimestamp += 1;
        } else if (!Number.isSafeInteger(timestamp)) {
            result.unsafeTimestamp += 1;
        } else if (timestamp === 0) {
            result.zeroTimestamp += 1;
        } else if (timestamp > nowSeconds + 86400) {
            result.futureTimestamp += 1;
        }
    }
    return result;
}

/**
 * Full structural observation of one captured collection.
 *
 * @param {object} capture - captureSyncdCollection result.
 * @returns {object} Structural report, metadata only.
 */
export function classifySyncdStructure(capture) {
    const snapshotRecords = capture?.snapshot?.records ?? [];
    const patchMutations = (capture?.patches ?? []).flatMap((patch) => patch.mutations ?? []);
    return {
        collection: capture?.collection,
        absent: !!capture?.absent,
        missingKey: !!capture?.missingKey,
        error: capture?.error,
        snapshot: validateSyncdRecords(snapshotRecords, { kind: 'snapshot' }),
        snapshotPairs: classifyMutationPairs(snapshotRecords),
        patchRecords: validateSyncdRecords(patchMutations, { kind: 'patch' }),
        patchPairs: classifyMutationPairs(patchMutations),
        patchVersions: validatePatchVersions(capture?.patches ?? []),
        patchSequence: classifyPatchSequence(
            numberOf(capture?.snapshot?.version?.version),
            capture?.patches ?? [],
        ),
        decoded: classifyDecodedActions(capture?.mutations ?? []),
        patchErrors: capture?.patchErrors ?? [],
    };
}

/**
 * Capture one collection and classify its structure.
 * Capture-only; nothing applied.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} collection - Syncd collection name.
 * @returns {Promise<object>} Structural report.
 */
export async function observeSyncdStructure(suki, collection) {
    return classifySyncdStructure(await captureSyncdCollection(suki, collection));
}
