/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Syncd orphan replay observation. Baileys 7.2.4 applies app-state
 * patches itself and drops records it cannot decrypt (missing
 * syncd key) with no orphan ledger; the bot's syncd-missing-key.js
 * only requests the key again, and orphan-addons.js defers message
 * add-ons, not syncd mutations. This module only observes: it
 * records that a mutation was orphaned (collection, key id, patch
 * version, reason, index fingerprint) and classifies whether a
 * later replay would even be eligible once the key arrives.
 * Nothing is decrypted, applied, or replayed here, and record
 * values and MACs are never stored.
 */

const SETTING_KEY = 'syncd-orphan-observations';
const MAX_ENTRIES = 200;
export const SYNCD_ORPHAN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function load(store) {
    try {
        const raw = store?.getSetting?.(SETTING_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function save(store, entries) {
    try {
        store?.setSetting?.(SETTING_KEY, JSON.stringify(entries));
    } catch {
        // Observation is best-effort bookkeeping.
    }
}

function prune(entries, now) {
    return entries
        .filter((entry) => entry && now - entry.firstSeenAt <= SYNCD_ORPHAN_TTL_MS)
        .slice(-MAX_ENTRIES);
}

/**
 * Whether one orphan could be replayed later, and why not.
 * Pure; eligibility never triggers a replay by itself.
 *
 * @param {object} entry - Orphan record.
 * @param {object} [opts]
 * @param {Set<string>|string[]} [opts.knownKeyIds] - Syncd key ids now held.
 * @param {number} [opts.now] - Epoch ms.
 * @returns {{eligible: boolean, reason: string}} Verdict.
 */
export function syncdOrphanReplayEligibility(entry, opts = {}) {
    const now = opts.now ?? Date.now();
    if (!entry?.collection || !entry?.indexFingerprint) {
        return { eligible: false, reason: 'incomplete-record' };
    }
    if (now - entry.firstSeenAt > SYNCD_ORPHAN_TTL_MS) {
        return { eligible: false, reason: 'expired' };
    }
    if (entry.reason === 'mac-failed') {
        return { eligible: false, reason: 'mac-failed-not-replayable' };
    }
    const known = opts.knownKeyIds ? new Set(opts.knownKeyIds) : undefined;
    if (entry.keyId && known && !known.has(entry.keyId)) {
        return { eligible: false, reason: 'key-still-missing' };
    }
    if (entry.keyId && !known) {
        return { eligible: false, reason: 'key-presence-unknown' };
    }
    return { eligible: true, reason: 'key-available' };
}

/**
 * Record one orphaned syncd mutation, deduped by collection and
 * index fingerprint; repeats only bump the sighting count.
 *
 * @param {object} store - Bot store.
 * @param {object} orphan
 * @param {string} orphan.collection - Syncd collection name.
 * @param {string} orphan.indexFingerprint - Short hash of the record index.
 * @param {string} [orphan.keyId] - Syncd key id the record needs.
 * @param {number} [orphan.patchVersion] - Patch version carrying it.
 * @param {string} [orphan.reason] - missing-key | mac-failed | decrypt-failed.
 * @param {number} [now] - Epoch ms.
 * @returns {object} The stored entry.
 */
export function recordSyncdOrphan(store, orphan, now = Date.now()) {
    const entries = prune(load(store), now);
    const existing = entries.find((entry) => entry.collection === orphan.collection
        && entry.indexFingerprint === orphan.indexFingerprint);
    if (existing) {
        existing.sightings += 1;
        existing.lastSeenAt = now;
        if (orphan.keyId) {
            existing.keyId = orphan.keyId;
        }
        save(store, entries);
        return existing;
    }
    const entry = {
        collection: String(orphan.collection),
        indexFingerprint: String(orphan.indexFingerprint).slice(0, 32),
        keyId: orphan.keyId ? String(orphan.keyId) : undefined,
        patchVersion: Number.isFinite(orphan.patchVersion) ? orphan.patchVersion : undefined,
        reason: orphan.reason ?? 'missing-key',
        sightings: 1,
        firstSeenAt: now,
        lastSeenAt: now,
    };
    entries.push(entry);
    save(store, prune(entries, now));
    return entry;
}

/**
 * Observed orphans with replay eligibility, newest first.
 *
 * @param {object} store - Bot store.
 * @param {object} [opts] - Passed to syncdOrphanReplayEligibility.
 * @returns {object[]} Entries with an `eligibility` verdict each.
 */
export function listSyncdOrphans(store, opts = {}) {
    const now = opts.now ?? Date.now();
    return prune(load(store), now)
        .map((entry) => ({ ...entry, eligibility: syncdOrphanReplayEligibility(entry, opts) }))
        .sort((a, b) => b.lastSeenAt - a.lastSeenAt);
}

/**
 * Drop the observation ledger. Observation data only; no syncd
 * state is touched.
 *
 * @param {object} store - Bot store.
 * @returns {number} Entries dropped.
 */
export function clearSyncdOrphans(store) {
    const count = load(store).length;
    save(store, []);
    return count;
}
