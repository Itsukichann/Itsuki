/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';

/**
 * Identity cutoff/pin. WA Web logs identity replacements
 * (WAWebIdentityReplacementLog, kept 30 days) and, on send,
 * WAWebSendIdentityCutoff checks recipients against that log:
 * a companion device whose identity was replaced after the
 * message was queued is cut off from receiving it under the
 * new key until the replacement is accounted for. Baileys
 * 7.2.4 has no cutoff or pin: a changed identity key silently
 * refreshes the session, and identity-alert.js only reports
 * the replacement after it landed.
 *
 * This is the bot-layer equivalent. The first identity seen
 * for a device is pinned by fingerprint (same truncated
 * SHA-256 identity-alert reports, never key material). A
 * later different fingerprint for that device marks a cutoff:
 * the pending fingerprint is held, the pin is not moved, and
 * bot-layer sends that would hand that contact a fresh sender
 * key (selective relay) refuse until the owner accepts the
 * new identity with .idpin accept, which re-pins. A change
 * arriving with no prior pin also cuts off, with no pinned
 * fingerprint, rather than silently trusting the new key.
 * Ordinary Baileys session use is not blocked: the session
 * already refreshed inside Baileys before this layer runs,
 * so the gate covers what the bot itself initiates.
 */

const SETTING = 'identity-pins';
const MAX_PINS = 1000;

/**
 * @param {Buffer | Uint8Array} bytes - Identity public key bytes.
 * @returns {string} Truncated SHA-256 fingerprint, 16 hex chars.
 */
export function fingerprintIdentity(bytes) {
    return createHash('sha256').update(Buffer.from(bytes)).digest('hex').slice(0, 16);
}

/**
 * @param {object} store - Bot store.
 * @returns {object} Pin records keyed by identity-store id.
 */
export function readIdentityPins(store) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(SETTING) || '{}');
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

function writeIdentityPins(store, pins) {
    const entries = Object.entries(pins);
    if (entries.length > MAX_PINS) {
        const cutoff = entries.filter(([, pin]) => pin?.status === 'cutoff');
        const pinned = entries
            .filter(([, pin]) => pin?.status !== 'cutoff')
            .sort((a, b) => (b[1]?.lastSeenAt ?? 0) - (a[1]?.lastSeenAt ?? 0))
            .slice(0, Math.max(0, MAX_PINS - cutoff.length));
        pins = Object.fromEntries([...cutoff, ...pinned]);
    }
    store.setSetting(SETTING, JSON.stringify(pins));
}

function validId(id) {
    return typeof id === 'string' && id.length > 0 && id.length <= 64;
}

function validFingerprint(fingerprint) {
    return typeof fingerprint === 'string' && /^[0-9a-f]{16}$/.test(fingerprint);
}

/**
 * Observe an identity fingerprint for one device. First sight
 * pins; a match refreshes lastSeenAt; a mismatch cuts off.
 *
 * @param {object} store - Bot store.
 * @param {string} id - Identity-store id, e.g. "628123456789.0".
 * @param {string} fingerprint - fingerprintIdentity output.
 * @param {number} [at] - Observation time, ms epoch.
 * @returns {{ action: string, pin: object | null }} What happened and the record.
 */
export function observeIdentity(store, id, fingerprint, at = Date.now()) {
    if (!validId(id) || !validFingerprint(fingerprint)) {
        return { action: 'ignored', pin: null };
    }
    const pins = readIdentityPins(store);
    const pin = pins[id];
    if (!pin) {
        pins[id] = {
            fingerprint,
            status: 'pinned',
            pinnedAt: at,
            lastSeenAt: at,
            pendingFingerprint: null,
            cutoffAt: null,
        };
        writeIdentityPins(store, pins);
        return { action: 'pinned', pin: pins[id] };
    }
    pin.lastSeenAt = at;
    if (pin.fingerprint === fingerprint) {
        if (pin.status === 'cutoff' && pin.pendingFingerprint === fingerprint) {
            pin.pendingFingerprint = null;
        }
        writeIdentityPins(store, pins);
        return { action: 'match', pin };
    }
    const already = pin.status === 'cutoff' && pin.pendingFingerprint === fingerprint;
    pin.status = 'cutoff';
    pin.pendingFingerprint = fingerprint;
    pin.cutoffAt = already ? pin.cutoffAt : at;
    writeIdentityPins(store, pins);
    return { action: already ? 'cutoff-held' : 'cutoff', pin };
}

/**
 * Record a replacement reported by identity-alert. With no
 * prior pin the new key is not trusted silently: the device
 * is cut off with no pinned fingerprint until accepted.
 *
 * @param {object} store - Bot store.
 * @param {string} id - Identity-store id.
 * @param {string} fingerprint - New identity fingerprint.
 * @param {number} [at] - Change time, ms epoch.
 * @returns {{ action: string, pin: object | null }} What happened and the record.
 */
export function noteIdentityChange(store, id, fingerprint, at = Date.now()) {
    if (!validId(id) || !validFingerprint(fingerprint)) {
        return { action: 'ignored', pin: null };
    }
    const pins = readIdentityPins(store);
    if (!pins[id]) {
        pins[id] = {
            fingerprint: null,
            status: 'cutoff',
            pinnedAt: null,
            lastSeenAt: at,
            pendingFingerprint: fingerprint,
            cutoffAt: at,
        };
        writeIdentityPins(store, pins);
        return { action: 'cutoff-unpinned', pin: pins[id] };
    }
    return observeIdentity(store, id, fingerprint, at);
}

/**
 * Accept the pending identity: re-pin to it and clear cutoff.
 *
 * @param {object} store - Bot store.
 * @param {string} id - Identity-store id.
 * @param {number} [at] - Accept time, ms epoch.
 * @returns {object | null} Updated record, or null when nothing pending.
 */
export function acceptIdentity(store, id, at = Date.now()) {
    const pins = readIdentityPins(store);
    const pin = pins[id];
    if (!pin?.pendingFingerprint) {
        return null;
    }
    pin.fingerprint = pin.pendingFingerprint;
    pin.pendingFingerprint = null;
    pin.status = 'pinned';
    pin.pinnedAt = at;
    pin.cutoffAt = null;
    pin.lastSeenAt = at;
    writeIdentityPins(store, pins);
    return pin;
}

/**
 * Manually pin an identity, replacing any existing record.
 *
 * @param {object} store - Bot store.
 * @param {string} id - Identity-store id.
 * @param {string} fingerprint - fingerprintIdentity output.
 * @param {number} [at] - Pin time, ms epoch.
 * @returns {object | null} Stored record, or null for invalid input.
 */
export function pinIdentity(store, id, fingerprint, at = Date.now()) {
    if (!validId(id) || !validFingerprint(fingerprint)) {
        return null;
    }
    const pins = readIdentityPins(store);
    pins[id] = {
        fingerprint,
        status: 'pinned',
        pinnedAt: at,
        lastSeenAt: at,
        pendingFingerprint: null,
        cutoffAt: null,
    };
    writeIdentityPins(store, pins);
    return pins[id];
}

/**
 * @param {object} store - Bot store.
 * @param {string} id - Identity-store id.
 * @returns {boolean} True when a pin was removed.
 */
export function unpinIdentity(store, id) {
    const pins = readIdentityPins(store);
    if (!pins[id]) {
        return false;
    }
    delete pins[id];
    writeIdentityPins(store, pins);
    return true;
}

function userPart(jid) {
    if (typeof jid !== 'string') {
        return null;
    }
    const user = jid.split('@')[0].split(':')[0].split('.')[0];
    return user || null;
}

function pinMatchesJid(id, jid) {
    const user = userPart(jid);
    if (!user || typeof jid !== 'string') {
        return false;
    }
    // Identity-store ids carry the JID domain: PN is
    // "user.device", LID is "user_1.device" (WAJIDDomains).
    const server = jid.split('@')[1] ?? '';
    const domain = { lid: '_1', hosted: '_2', 'hosted.lid': '_3' }[server] ?? '';
    return id.startsWith(`${user}${domain}.`)
        || (domain === '' && id.startsWith(`${user}_0.`));
}

/**
 * Cutoff records covering any of the given user/device JIDs.
 * A cutoff on any device of a user covers the user, since a
 * sender key handed to the user reaches their devices.
 *
 * @param {object} store - Bot store.
 * @param {string[]} jids - User or device JIDs, PN or LID form.
 * @returns {Array<{ id: string, pin: object }>} Matching cutoff records.
 */
export function cutoffForJids(store, jids) {
    const pins = readIdentityPins(store);
    const matches = [];
    for (const [id, pin] of Object.entries(pins)) {
        if (pin?.status !== 'cutoff') {
            continue;
        }
        if ((jids ?? []).some((jid) => pinMatchesJid(id, jid))) {
            matches.push({ id, pin });
        }
    }
    return matches;
}

/**
 * @param {object} store - Bot store.
 * @param {string[]} jids - User or device JIDs.
 * @returns {boolean} True when any is under identity cutoff.
 */
export function isIdentityCutoff(store, jids) {
    return cutoffForJids(store, jids).length > 0;
}

/**
 * Cutoff handle bound to a store, for app wiring.
 *
 * @param {object} options - Handle options.
 * @param {object} options.store - Bot store.
 * @param {import('pino').Logger} [options.logger]
 * @returns {object} observe/noteChange/isCutoff bound to the store.
 */
export function createIdentityCutoff({ store, logger }) {
    const log = logger?.child({ module: 'identity-cutoff' });
    return {
        observe(id, fingerprint) {
            const result = observeIdentity(store, id, fingerprint);
            if (result.action === 'cutoff') {
                log?.warn({ id }, 'identity differs from pin; cutoff marked');
            }
            return result;
        },
        noteChange(id, fingerprint) {
            const result = noteIdentityChange(store, id, fingerprint);
            if (result.action.startsWith('cutoff')) {
                log?.warn({ id, action: result.action }, 'identity cutoff marked');
            }
            return result;
        },
        isCutoff(jids) {
            return isIdentityCutoff(store, jids);
        },
    };
}
