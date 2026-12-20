/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Identity dhash invalidation audit. Privacy exception lists
 * carry a dhash the server checks on write (privacy.js: a stale
 * dhash answers 409 and the list is refetched); Baileys 7.2.4
 * has no privacy-list API at all. Nothing records how the dhash
 * evolves, so a 409 looks identical whether the list changed on
 * another device or the server invalidated the hash alone. This
 * keeps per-category snapshots (dhash fingerprint and user count
 * only, never the user list) and classifies each transition:
 * unchanged, list-changed, dhash-only invalidation, or the
 * suspicious list-changed-without-dhash. Read-only observation;
 * no privacy write is made or retried here.
 */

import { createHash } from 'node:crypto';

const SETTING_KEY = 'identity-dhash-snapshots';
const MAX_CATEGORIES = 16;

function fingerprintOf(dhash) {
    return dhash
        ? createHash('sha256').update(String(dhash)).digest('hex').slice(0, 16)
        : undefined;
}

function load(store) {
    try {
        const raw = store?.getSetting?.(SETTING_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function save(store, snapshots) {
    try {
        store?.setSetting?.(SETTING_KEY, JSON.stringify(snapshots));
    } catch {
        // Audit bookkeeping is best-effort.
    }
}

/**
 * Classify one dhash transition. Pure.
 *
 * @param {object|undefined} previous - Earlier snapshot.
 * @param {object} current - {dhashFingerprint, userCount}.
 * @returns {string} Transition kind.
 */
export function classifyDhashTransition(previous, current) {
    if (!previous) {
        return 'first-seen';
    }
    const dhashChanged = previous.dhashFingerprint !== current.dhashFingerprint;
    const usersChanged = previous.userCount !== current.userCount;
    if (!dhashChanged && !usersChanged) {
        return 'unchanged';
    }
    if (dhashChanged && usersChanged) {
        return 'list-changed';
    }
    if (dhashChanged) {
        return 'dhash-only-invalidation';
    }
    return 'users-changed-without-dhash';
}

/**
 * Record one privacy-list snapshot and classify the transition.
 *
 * @param {object} store - Bot store.
 * @param {object} snapshot
 * @param {string} snapshot.category - Privacy category name.
 * @param {string} [snapshot.dhash] - Raw dhash; only its fingerprint is kept.
 * @param {number} snapshot.userCount - Exception-list size.
 * @param {number} [now] - Epoch ms.
 * @returns {object} Stored snapshot plus transition kind.
 */
export function recordDhashSnapshot(store, snapshot, now = Date.now()) {
    const snapshots = load(store);
    const category = String(snapshot.category).slice(0, 64);
    const current = {
        category,
        dhashFingerprint: fingerprintOf(snapshot.dhash),
        hasDhash: Boolean(snapshot.dhash),
        userCount: Number(snapshot.userCount) || 0,
        at: now,
    };
    const previous = snapshots[category];
    const transition = classifyDhashTransition(previous, current);
    if (Object.keys(snapshots).length < MAX_CATEGORIES || previous) {
        snapshots[category] = {
            ...current,
            transitions: {
                ...(previous?.transitions ?? {}),
                [transition]: (previous?.transitions?.[transition] ?? 0) + 1,
            },
        };
        save(store, snapshots);
    }
    return { ...current, transition, previousAt: previous?.at };
}

/**
 * All recorded dhash snapshots, newest first.
 *
 * @param {object} store - Bot store.
 * @returns {object[]} Snapshots with transition tallies.
 */
export function listDhashSnapshots(store) {
    return Object.values(load(store)).sort((a, b) => b.at - a.at);
}
