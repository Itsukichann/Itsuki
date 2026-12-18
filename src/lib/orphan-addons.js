/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

const SETTING_KEY = 'orphan-addons';
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING = 500;

const replayHandlers = new Map();
let pending = null;

function clone(value) {
    return JSON.parse(JSON.stringify(value, (name, item) => (
        item instanceof Uint8Array ? { $bytes: Buffer.from(item).toString('base64') } : item
    )), (name, item) => (
        item && typeof item === 'object' && typeof item.$bytes === 'string'
            ? Buffer.from(item.$bytes, 'base64')
            : item
    ));
}

function load(store) {
    if (pending !== null) {
        return pending;
    }
    pending = [];
    try {
        const raw = store?.getSetting?.(SETTING_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed)) {
            pending = parsed.filter((entry) => entry?.kind && entry?.parentKey?.id
                && entry.expiresAt > Date.now());
        }
    } catch {
        pending = [];
    }
    return pending;
}

function save(store) {
    try {
        store?.setSetting?.(SETTING_KEY, JSON.stringify(pending ?? []));
    } catch {
        // Pending add-ons are best-effort; memory still holds them.
    }
}

function prune(store) {
    const entries = load(store);
    const now = Date.now();
    const kept = entries.filter((entry) => entry.expiresAt > now);
    pending = kept.slice(-MAX_PENDING);
    if (pending.length !== entries.length) {
        save(store);
    }
    return pending;
}

/**
 * Register the replay function for one deferred add-on kind. The
 * handler receives the stored payload plus the handler context
 * the flush was called with.
 *
 * @param {string} kind - Add-on kind, e.g. `reaction`.
 * @param {(payload: unknown, ctx: object) => Promise<void> | void} handler - Replay function.
 */
export function registerOrphanReplay(kind, handler) {
    replayHandlers.set(kind, handler);
}

/**
 * Whether the parent message an add-on targets is already stored.
 *
 * @param {object} store - Store handle.
 * @param {object} key - Parent message key.
 * @returns {boolean} True when the parent is known.
 */
export function parentKnown(store, key) {
    if (!store?.getMessage || !key?.remoteJid || !key?.id) {
        return true;
    }
    try {
        return store.getMessage(key) !== undefined;
    } catch {
        return true;
    }
}

/**
 * Defer an add-on whose parent message is not stored yet. The
 * entry persists in the settings store, so it survives a restart
 * while history sync catches up; it expires after a day and the
 * queue keeps at most the newest 500 entries. Deferring the same
 * kind and dedupe id again replaces the older entry.
 *
 * @param {object} store - Store handle.
 * @param {object} entry - Deferred add-on.
 * @param {string} entry.kind - Add-on kind with a registered replay handler.
 * @param {object} entry.parentKey - Key of the missing parent message.
 * @param {string} entry.dedupeId - Stable id of this add-on instance.
 * @param {unknown} entry.payload - Serializable payload handed to the replay handler.
 */
export function deferAddon(store, { kind, parentKey, dedupeId, payload }) {
    const entries = prune(store).filter(
        (entry) => !(entry.kind === kind && entry.dedupeId === dedupeId),
    );
    entries.push({
        kind,
        parentKey: { remoteJid: parentKey.remoteJid, id: parentKey.id, fromMe: parentKey.fromMe === true },
        dedupeId,
        payload: clone(payload),
        expiresAt: Date.now() + TTL_MS,
    });
    pending = entries.slice(-MAX_PENDING);
    save(store);
}

/**
 * Replay every deferred add-on whose parent has since been
 * stored, oldest first. Entries without a registered handler yet
 * stay queued until their handler module loads and a later flush
 * runs.
 *
 * @param {object} store - Store handle.
 * @param {object} [ctx] - Handler context passed to replay handlers.
 * @returns {Promise<number>} How many add-ons were replayed.
 */
export async function flushOrphanAddons(store, ctx = {}) {
    const entries = prune(store);
    if (entries.length === 0) {
        return 0;
    }
    const ready = [];
    const waiting = [];
    for (const entry of entries) {
        if (replayHandlers.has(entry.kind) && parentKnown(store, entry.parentKey)) {
            ready.push(entry);
        } else {
            waiting.push(entry);
        }
    }
    if (ready.length === 0) {
        return 0;
    }
    pending = waiting;
    save(store);
    let replayed = 0;
    for (const entry of ready) {
        try {
            await replayHandlers.get(entry.kind)(clone(entry.payload), ctx);
            replayed++;
        } catch {
            // A failed replay drops the add-on, like a failed live emit.
        }
    }
    return replayed;
}

/**
 * How many add-ons are currently deferred.
 *
 * @param {object} store - Store handle.
 * @returns {number} Pending count after expiry pruning.
 */
export function pendingOrphanCount(store) {
    return prune(store).length;
}
