/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * shareOwnPn syncd observation. WA Web's
 * WAWebShareOwnPnSync (regular collection, version 8)
 * applies SET mutations whose index is
 * ["shareOwnPn", <lid>] by marking that LID's metadata
 * shareOwnPn, counts non-SET operations as unsupported,
 * and counts a non-WID index part as malformed. Baileys
 * 7.2.4 decodes the mutation like any other but has no
 * shareOwnPn action handler, so the flag never lands.
 *
 * Safe version: classify decoded mutations only. The
 * LID metadata is not written and no phone number is
 * shared with anyone; this only proves whether the
 * account carries shareOwnPn grants and whether they
 * are well-formed.
 */

import { captureSyncdCollection } from './syncd-capture-observe.js';

export const SHARE_OWN_PN_ACTION = 'shareOwnPn';
export const SHARE_OWN_PN_COLLECTION = 'regular';

function isLid(value) {
    return typeof value === 'string' && /^\d+@(lid|hosted\.lid)$/.test(value);
}

function numberOf(value) {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    const number = value?.toNumber?.();
    return Number.isFinite(number) ? number : undefined;
}

/**
 * Classify decoded syncd mutations for shareOwnPn.
 *
 * @param {object[]} mutations - Decoded {index, syncAction, operation?, source?} list.
 * @returns {object} Counts and well-formed grant LIDs.
 */
export function classifyShareOwnPn(mutations) {
    const result = {
        total: 0,
        grants: [],
        malformed: 0,
        unsupportedOperation: 0,
        operationUnobservable: 0,
        newestTimestamp: undefined,
    };
    for (const mutation of mutations ?? []) {
        const index = Array.isArray(mutation?.index) ? mutation.index : [];
        if (index[0] !== SHARE_OWN_PN_ACTION) {
            continue;
        }
        result.total += 1;
        const operation = mutation.operation;
        if (operation === undefined && mutation.source === 'patch') {
            result.operationUnobservable += 1;
        } else if (operation !== undefined && operation !== 0 && operation !== 'set') {
            result.unsupportedOperation += 1;
            continue;
        }
        if (!isLid(index[1])) {
            result.malformed += 1;
            continue;
        }
        result.grants.push(index[1]);
        const timestamp = numberOf(mutation.syncAction?.value?.timestamp);
        if (timestamp && (!result.newestTimestamp || timestamp > result.newestTimestamp)) {
            result.newestTimestamp = timestamp;
        }
    }
    result.grants = [...new Set(result.grants)];
    return result;
}

/**
 * Capture the regular collection and classify its
 * shareOwnPn mutations. Capture-only; nothing applied.
 *
 * @param {object} suki - Baileys socket.
 * @returns {Promise<object>} Classification plus capture state.
 */
export async function observeShareOwnPn(suki) {
    const capture = await captureSyncdCollection(suki, SHARE_OWN_PN_COLLECTION);
    return {
        ...classifyShareOwnPn(capture.mutations),
        absent: capture.absent,
        missingKey: capture.missingKey,
        error: capture.error,
        decodedMutations: capture.mutations.length,
    };
}
