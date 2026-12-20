/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Username account-sync observation, existence only.
 * The syncd value proto Baileys 7.2.4 carries exposes
 * usernameChatStartMode and pinAction fields, and the
 * account proto carries username/isUsernameDeleted, but
 * Baileys has no username account-sync handler: decoded
 * mutations with those fields are dropped by its app
 * state processing, and no WA Web module in the mined
 * set names a username sync action.
 *
 * Safe version: count decoded mutations whose index or
 * value carries username/pin/state/revoked signals and
 * report presence only. Username and PIN values are
 * never read out, stored, or printed; a field counts as
 * present whether or not its value is meaningful.
 */

import { captureSyncdCollection } from './syncd-capture-observe.js';

export const USERNAME_SYNC_COLLECTIONS = ['regular', 'regular_low'];

const VALUE_SIGNALS = [
    ['usernameChatStartMode', 'chatStartMode'],
    ['pinAction', 'pin'],
    ['username', 'username'],
    ['isUsernameDeleted', 'revoked'],
    ['usernameRevoked', 'revoked'],
    ['usernameState', 'state'],
];

/**
 * Classify decoded mutations for username account-sync
 * signals, existence only.
 *
 * @param {object[]} mutations - Decoded {index, syncAction} list.
 * @returns {object} Presence counts per signal; no values.
 */
export function classifyUsernameAccountSync(mutations) {
    const result = {
        decodedMutations: (mutations ?? []).length,
        usernameIndexMutations: 0,
        signals: { chatStartMode: 0, pin: 0, username: 0, revoked: 0, state: 0 },
        collections: {},
    };
    for (const mutation of mutations ?? []) {
        const index = Array.isArray(mutation?.index) ? mutation.index : [];
        const value = mutation?.syncAction?.value ?? {};
        let matched = false;
        if (typeof index[0] === 'string' && /username/i.test(index[0])) {
            result.usernameIndexMutations += 1;
            matched = true;
        }
        for (const [field, signal] of VALUE_SIGNALS) {
            if (value[field] !== undefined && value[field] !== null) {
                result.signals[signal] += 1;
                matched = true;
            }
        }
        if (matched && mutation.collection) {
            result.collections[mutation.collection] = (result.collections[mutation.collection] ?? 0) + 1;
        }
    }
    result.anySignal = result.usernameIndexMutations > 0
        || Object.values(result.signals).some((count) => count > 0);
    return result;
}

/**
 * Capture the likely collections and classify. Each
 * capture is read-only and nothing is applied.
 *
 * @param {object} suki - Baileys socket.
 * @param {string[]} [collections] - Collections to capture.
 * @returns {Promise<object>} Classification plus per-collection state.
 */
export async function observeUsernameAccountSync(suki, collections = USERNAME_SYNC_COLLECTIONS) {
    const mutations = [];
    const captures = [];
    for (const collection of collections) {
        try {
            const capture = await captureSyncdCollection(suki, collection);
            captures.push({
                collection,
                absent: capture.absent,
                missingKey: capture.missingKey,
                error: capture.error,
                decoded: capture.mutations.length,
            });
            for (const mutation of capture.mutations) {
                mutations.push({ ...mutation, collection });
            }
        } catch (error) {
            captures.push({ collection, error: error?.message ?? String(error), decoded: 0 });
        }
    }
    return { ...classifyUsernameAccountSync(mutations), captures };
}
