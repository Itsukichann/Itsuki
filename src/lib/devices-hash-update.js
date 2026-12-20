/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Hash-only `devices` update notifications. Baileys 7.2.4
 * handleDevicesNotification (lib/Socket/messages-recv.js)
 * only reads device_hash plus <device> children and skips
 * the notification when no device child is present, so an
 * <update> carrying only a contact hash never refreshes
 * anything. The hash is the first three base64 characters
 * of md5(user + "WA_ADD_NOTIF"); matching it against known
 * users and resyncing only the matches through Baileys'
 * own getUSyncDevices (cache off, which rewrites the
 * stored device-list and the in-memory cache) is the gap
 * built here. Unknown hashes are dropped: a three
 * character hash is never a reason to fetch a stranger.
 */

import { createHash } from 'node:crypto';
import { deviceSyncTargets } from './device-maintenance.js';

export const CONTACT_HASH_COOLDOWN_MS = 60 * 1000;
export const CONTACT_HASH_MAX_MATCHES = 20;
const KNOWN_CACHE_MS = 5 * 60 * 1000;
const DOMAIN_SERVERS = { 0: 's.whatsapp.net', 1: 'lid', 128: 'hosted', 129: 'hosted.lid' };

/**
 * Contact hash for one user part.
 *
 * @param {string} user - Bare user part of a JID.
 * @returns {string} First three base64 chars of the md5.
 */
export function contactHashForUser(user) {
    return createHash('md5').update(`${user}WA_ADD_NOTIF`, 'utf8').digest('base64').slice(0, 3);
}

function children(node) {
    return Array.isArray(node?.content) ? node.content : [];
}

/**
 * Parse a hash-only devices update stanza.
 *
 * @param {object} node - Raw incoming stanza node.
 * @returns {{contactHash: string} | undefined} Parsed hash, when hash-only.
 */
export function parseHashOnlyDevicesUpdate(node) {
    if (node?.tag !== 'notification' || node.attrs?.type !== 'devices') {
        return undefined;
    }
    const update = children(node).find((child) => child?.tag === 'update');
    if (!update || children(update).some((child) => child?.tag === 'device')) {
        return undefined;
    }
    const contactHash = update.attrs?.contact_hash
        ?? update.attrs?.contactHash
        ?? update.attrs?.hash
        ?? node.attrs?.contact_hash
        ?? node.attrs?.contactHash;
    if (typeof contactHash !== 'string' || contactHash.length < 3) {
        return undefined;
    }
    return { contactHash: contactHash.slice(0, 3) };
}

function userPart(jid) {
    return typeof jid === 'string' ? jid.split('@')[0].split(':')[0].split('_')[0] : '';
}

/**
 * Known JIDs whose contact hash matches. Pure.
 *
 * @param {string} contactHash - Three character hash.
 * @param {string[]} knownJids - Candidate known user JIDs.
 * @returns {string[]} Matched JIDs, deduplicated, capped.
 */
export function matchKnownContactHash(contactHash, knownJids) {
    const matched = [];
    const seen = new Set();
    for (const jid of knownJids ?? []) {
        if (!jid || seen.has(jid)) {
            continue;
        }
        seen.add(jid);
        if (contactHashForUser(userPart(jid)) === contactHash) {
            matched.push(jid);
            if (matched.length >= CONTACT_HASH_MAX_MATCHES) {
                break;
            }
        }
    }
    return matched;
}

async function knownJids({ keys, store, ownJids }) {
    const targets = await deviceSyncTargets({ keys, store, cap: 5000 });
    const jids = new Set(targets.jids);
    if (typeof keys?.listIds === 'function') {
        for await (const id of keys.listIds('session')) {
            const match = /^([^._]+)(?:_(\d+))?\.\d+(?:_status)?$/.exec(String(id));
            const server = match && DOMAIN_SERVERS[Number(match[2] ?? 0)];
            if (server) {
                jids.add(`${match[1]}@${server}`);
            }
        }
    }
    for (const jid of ownJids ?? []) {
        if (jid) {
            jids.add(jid.split(':')[0].includes('@') ? `${userPart(jid)}@${jid.split('@')[1]}` : jid);
        }
    }
    return [...jids];
}

/**
 * Frame handler for hash-only devices updates.
 *
 * @param {object} opts
 * @param {object} opts.suki - Baileys socket with getUSyncDevices.
 * @param {object} [opts.keys] - Signal key store with listIds.
 * @param {object} [opts.store] - Bot store for LID lookups.
 * @param {import('pino').Logger} [opts.logger]
 * @param {boolean} [opts.enabled] - Default true.
 * @param {string[]} [opts.ownJids] - Own PN/LID JIDs, also known.
 * @param {() => Promise<string[]>} [opts.getKnownJids] - Known JID source override for tests.
 * @param {number} [opts.cooldownMs] - Per-JID resync cooldown.
 * @param {() => number} [opts.now] - Clock override for tests.
 * @returns {{handleFrame: (node: object) => Promise<object>}} Handler.
 */
export function createDevicesHashUpdateHandler(opts) {
    const log = opts.logger?.child({ module: 'devices-hash-update' });
    const cooldownMs = opts.cooldownMs ?? CONTACT_HASH_COOLDOWN_MS;
    const now = opts.now ?? Date.now;
    const lastResync = new Map();
    let knownCache;
    let knownCacheAt = 0;

    async function resolveKnown() {
        if (opts.getKnownJids) {
            return opts.getKnownJids();
        }
        if (knownCache && now() - knownCacheAt < KNOWN_CACHE_MS) {
            return knownCache;
        }
        knownCache = await knownJids({
            keys: opts.keys,
            store: opts.store,
            ownJids: opts.ownJids ?? [opts.suki?.user?.id, opts.suki?.user?.lid],
        });
        knownCacheAt = now();
        return knownCache;
    }

    async function handleFrame(node) {
        const parsed = parseHashOnlyDevicesUpdate(node);
        if (!parsed || opts.enabled === false) {
            return { handled: false };
        }
        const matched = matchKnownContactHash(parsed.contactHash, await resolveKnown());
        if (!matched.length) {
            log?.debug('hash-only devices update matched no known user; dropped');
            return { handled: true, matched: 0, resynced: [] };
        }
        const due = matched.filter((jid) => now() - (lastResync.get(jid) ?? 0) >= cooldownMs);
        if (!due.length) {
            return { handled: true, matched: matched.length, resynced: [], cooledDown: true };
        }
        for (const jid of due) {
            lastResync.set(jid, now());
        }
        const devices = await opts.suki.getUSyncDevices(due, false, false);
        log?.info(
            { matched: matched.length, resynced: due.length, devices: devices?.length ?? 0 },
            'hash-only devices update resynced known user devices',
        );
        return { handled: true, matched: matched.length, resynced: due, devices: devices?.length ?? 0 };
    }

    return { handleFrame };
}
