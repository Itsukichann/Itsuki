/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    areJidsSameUser,
    isHostedPnUser,
    isLidUser,
    isPnUser,
    jidNormalizedUser,
} from '@whiskeysockets/baileys';

/**
 * Predicate traps, verified against Baileys 7.2.0
 * (lib/WABinary/jid-utils.js): `isLidUser` is endsWith('@lid'), so
 * '@hosted.lid' is not a LID user by it; `isPnUser` excludes
 * '@hosted' (see `isHostedPnUser`); `isJidMetaAI` is endsWith('@bot')
 * and does not match the Meta AI service JID. Always use the
 * predicate matching the exact question asked, never a nearby one.
 */

/**
 * @typedef {object} SenderKey
 * @property {string} [pn] - Phone-number JID of the sender, when known.
 * @property {string} [lid] - LID JID of the sender, when known.
 */

/**
 * @typedef {object} StoreLidResolver
 * @property {(lid: string) => string | null} getPNForLID - Store lookup; null is a normal outcome.
 * @property {(pn: string) => string | null} getLIDForPN - Store lookup; null is a normal outcome.
 */

/**
 * @typedef {object} BaileysLidMapping
 * @property {(lid: string) => Promise<string | null>} getPNForLID - Cache/store lookup only; never touches the network.
 * @property {(pn: string) => Promise<string | null>} getLIDForPN - May fall back to a USync lookup.
 */

/**
 * @typedef {object} LidResolutionDeps
 * @property {StoreLidResolver} [store] - Own store facade, consulted first.
 * @property {BaileysLidMapping} [lidMapping] - Baileys mapping store, reached at runtime via `suki.signalRepository.lidMapping`.
 */

function isNonEmptyString(value) {
    return typeof value === 'string' && value.length > 0;
}

function isPnJid(value) {
    return isNonEmptyString(value) && (isPnUser(value) || isHostedPnUser(value));
}

function isLidJid(value) {
    return isNonEmptyString(value) && isLidUser(value);
}

async function tryResolve(source) {
    try {
        const value = await source();
        return isNonEmptyString(value) ? value : null;
    } catch {
        return null;
    }
}

/**
 * Derive the sender key from a message key. Baileys populates only the
 * chat-kind-applicable alt field at decode time, and the alt field
 * carries the PN for LID-addressed messages and the LID for
 * PN-addressed ones, so candidates are filtered by server predicate
 * in the proven order rather than taken raw. An empty-string
 * candidate never shadows a later one. No alt field is synthesized,
 * and `recipientAlt` is never read.
 *
 * @param {import('@whiskeysockets/baileys').WAMessageKey} key - Message key from a decoded stanza.
 * @returns {SenderKey} The sender PN and LID, each undefined when unknown.
 */
export function deriveSenderKey(key) {
    const candidates = [
        key?.remoteJidAlt,
        key?.participantAlt,
        key?.remoteJid,
        key?.participant,
    ];
    const pn = candidates.find(isPnJid);
    const lid = [key?.remoteJid, key?.participant, key?.remoteJidAlt, key?.participantAlt].find(isLidJid);
    return { pn, lid };
}

/**
 * Resolve a LID to its PN through the store, then Baileys'
 * mapping store. Neither source touches the network for this
 * direction. A failed source resolves as unmapped.
 *
 * @param {string} lid - LID JID to resolve.
 * @param {LidResolutionDeps} [deps] - Resolution sources.
 * @returns {Promise<string | null>} The PN, or null when unresolvable.
 */
export async function resolveLidToPn(lid, deps = {}) {
    if (!isLidJid(lid)) {
        return null;
    }
    const fromStore = deps.store ? await tryResolve(() => deps.store.getPNForLID(lid)) : null;
    if (fromStore !== null) {
        return fromStore;
    }
    if (!deps.lidMapping) {
        return null;
    }
    return tryResolve(() => deps.lidMapping.getPNForLID(lid));
}

/**
 * Resolve a PN to its LID through the store, then Baileys'
 * mapping store. The Baileys source may fall back to a USync
 * lookup. A failed source resolves as unmapped.
 *
 * @param {string} pn - Phone-number JID to resolve.
 * @param {LidResolutionDeps} [deps] - Resolution sources.
 * @returns {Promise<string | null>} The LID, or null when unresolvable.
 */
export async function resolvePnToLid(pn, deps = {}) {
    if (!isPnJid(pn)) {
        return null;
    }
    const fromStore = deps.store ? await tryResolve(() => deps.store.getLIDForPN(pn)) : null;
    if (fromStore !== null) {
        return fromStore;
    }
    if (!deps.lidMapping) {
        return null;
    }
    return tryResolve(() => deps.lidMapping.getLIDForPN(pn));
}

/**
 * Derive the sender key, resolving the PN from the LID when the key
 * carries no PN. Resolution never touches the network. An
 * unresolvable sender keeps `pn` undefined, which denies every
 * fail-closed gate.
 *
 * @param {import('@whiskeysockets/baileys').WAMessageKey} key - Message key from a decoded stanza.
 * @param {LidResolutionDeps} [deps] - Resolution sources.
 * @returns {Promise<SenderKey>} The sender PN and LID, each undefined when unknown.
 */
export async function resolveSenderKey(key, deps = {}) {
    const derived = deriveSenderKey(key);
    if (derived.pn !== undefined || derived.lid === undefined) {
        return derived;
    }
    const pn = await resolveLidToPn(derived.lid, deps);
    return { pn: pn ?? undefined, lid: derived.lid };
}

function normalizeListEntry(entry) {
    const trimmed = typeof entry === 'string' ? entry.trim() : '';
    // jidDecode returns undefined for a bare number, so an owner
    // entry without a server never matches; treat it as a PN.
    return trimmed.includes('@') ? trimmed : `${trimmed}@s.whatsapp.net`;
}

/**
 * Owner JIDs to message: bare numbers become PN JIDs, entries
 * already carrying a server pass through, empty entries and
 * entries whose user part is not digits are dropped. This only
 * resolves destinations for outbound owner notices; identity
 * decisions still use `isOwner`.
 *
 * @param {string[]} [owners] - Owner entries from config.
 * @returns {string[]} Deduplicated owner JIDs.
 */
export function resolveOwnerJids(owners) {
    const seen = new Set();
    const jids = [];
    for (const entry of owners ?? []) {
        const trimmed = typeof entry === 'string' ? entry.trim() : '';
        if (trimmed === '') {
            continue;
        }
        const jid = normalizeListEntry(trimmed);
        if (!/^\d+$/.test(jid.split('@')[0])) {
            continue;
        }
        if (seen.has(jid)) {
            continue;
        }
        seen.add(jid);
        jids.push(jid);
    }
    return jids;
}

function isListed(identity, list) {
    if (!isNonEmptyString(identity?.pn)) {
        return false;
    }
    return (list ?? []).some((entry) => areJidsSameUser(identity.pn, normalizeListEntry(entry)));
}

/**
 * Owner check. Denies on an unresolvable identity, never grants.
 *
 * @param {SenderKey} identity - Derived sender key.
 * @param {string[]} [owners] - Owner JIDs from config.
 * @returns {boolean} True only when the sender PN matches an owner.
 */
export function isOwner(identity, owners) {
    return isListed(identity, owners);
}

/**
 * Staff check: owner or admin. Denies on an unresolvable identity,
 * never grants.
 *
 * @param {SenderKey} identity - Derived sender key.
 * @param {object} [staff] - Staff lists from config.
 * @param {string[]} [staff.owners] - Owner JIDs.
 * @param {string[]} [staff.admins] - Admin JIDs.
 * @returns {boolean} True only when the sender PN matches staff.
 */
export function isStaff(identity, staff) {
    return isListed(identity, staff?.owners) || isListed(identity, staff?.admins);
}

/**
 * Same-user comparison by user portion only; device suffixes do
 * not distinguish users. The sanctioned comparison for all
 * identity decisions outside this module.
 *
 * @param {string} jid1 - First JID.
 * @param {string} jid2 - Second JID.
 * @returns {boolean} True when both decode to the same user.
 */
export function isSameUser(jid1, jid2) {
    return areJidsSameUser(jid1, jid2);
}

/**
 * Bare-user form of a JID: device and agent suffixes stripped,
 * `c.us` mapped to `s.whatsapp.net`. Use at presentation
 * boundaries only; identity decisions compare with `isSameUser`.
 *
 * @param {string} jid - JID to normalize.
 * @returns {string} The bare-user JID, or '' when undecodable.
 */
export function normalizedUser(jid) {
    return jidNormalizedUser(jid);
}
