/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Device maintenance candidates Baileys 7.2.4 leaves to the
 * host: a daily ADV device-list expiry check, a pending
 * device-list resync after time offline, and a dry-run-first
 * cleanup of structurally corrupt Signal session rows.
 *
 * Baileys facts this builds on, checked in the 7.2.4 tree:
 * the stored `device-list` record is only `string[]` device
 * ids per user, with no timestamp, and it is written only on
 * a USync device fetch (`getUSyncDevices` with cache off);
 * `devices` notifications update the in-memory cache (5
 * minute TTL) and delete removed sessions, but never the
 * stored list, and notifications missed while offline are
 * simply gone. The ADV signed key-index-list expiry itself
 * is already verified read-only by `checkAdvDeviceList` in
 * adv.js (AB props `num_days_key_index_list_expiration` and
 * `num_days_before_device_expiry_check`); this module only
 * schedules it daily and alerts near expiry. Session rows
 * are native bytes or a legacy `{ _sessions }` record; only
 * rows that are provably unusable in either shape are ever
 * deleted, and only on an explicit apply.
 */

export const EXPIRY_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const SYNC_MIN_INTERVAL_MS = 10 * 60 * 1000;
export const MAX_SYNC_USERS = 200;
export const MAX_CLEAN_DELETE = 100;

const SETTING_LAST_EXPIRY = 'deviceMaint.lastExpiryCheckAt';
const SETTING_EXPIRY_VERDICT = 'deviceMaint.expiryVerdict';
const SETTING_PENDING_SYNC = 'deviceMaint.pendingSync';
const SETTING_LAST_SYNC = 'deviceMaint.lastSyncAt';
const DOMAIN_SERVERS = { 0: 's.whatsapp.net', 1: 'lid', 128: 'hosted', 129: 'hosted.lid' };

function readSetting(store, key) {
    try {
        return store?.getSetting?.(key);
    } catch {
        return undefined;
    }
}

function writeSetting(store, key, value) {
    try {
        if (value === undefined) {
            store?.deleteSetting?.(key);
        } else {
            store?.setSetting?.(key, value);
        }
    } catch {
        // Settings are bookkeeping; never break the bot for them.
    }
}

function readJsonSetting(store, key) {
    try {
        const raw = readSetting(store, key);
        return raw ? JSON.parse(raw) : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Expiry verdict for one checkAdvDeviceList result. Pure.
 *
 * @param {object} result - Verdict from checkAdvDeviceList.
 * @param {number} [nowSec] - Current unix seconds.
 * @returns {{level: string, ageDays?: number, daysLeft?: number, reasons: string[]}} Verdict.
 */
export function expiryVerdict(result, nowSec = Math.floor(Date.now() / 1000)) {
    const reasons = [];
    if (!result || result.kind === 'omitted') {
        if (result?.companionWithoutSignedBytes) {
            reasons.push('server tidak memberi signed key-index-list padahal ada device companion');
            return { level: 'alert', reasons };
        }
        reasons.push('tidak ada signed key-index-list (daftar primary saja)');
        return { level: 'ok', reasons };
    }
    if (result.kind !== 'signed') {
        reasons.push(`signed key-index-list tidak terbaca (${result.kind})`);
        return { level: 'alert', reasons };
    }
    let alert = false;
    if (!result.signatureValid) {
        alert = true;
        reasons.push(`signature tidak valid: ${result.signatureReason ?? 'tidak diketahui'}`);
    }
    const dropped = (result.fates ?? []).filter((fate) => !fate.kept);
    if (dropped.length) {
        reasons.push(`${dropped.length} device di luar validIndexes: ${dropped.map((fate) => fate.id).join(', ')}`);
    }
    const ageDays = (nowSec - result.timestamp) / 86400;
    const expiryDays = result.expiryDays || 35;
    const beforeDays = result.beforeDays || 7;
    const daysLeft = expiryDays - ageDays;
    if (ageDays >= expiryDays) {
        alert = true;
        reasons.push(`list kedaluwarsa: umur ${ageDays.toFixed(1)} hari dari batas ${expiryDays} hari`);
    } else if (ageDays >= expiryDays - beforeDays) {
        reasons.push(`list dekat kedaluwarsa: sisa ${daysLeft.toFixed(1)} hari`);
    }
    const level = alert ? 'alert' : reasons.length ? 'warn' : 'ok';
    if (level === 'ok') {
        reasons.push(`list sehat, sisa ${daysLeft.toFixed(1)} hari`);
    }
    return { level, ageDays, daysLeft, reasons };
}

/**
 * Whether the daily expiry check is due. Pure.
 *
 * @param {object} store - Bot store with getSetting.
 * @param {number} [nowMs] - Current epoch ms.
 * @returns {boolean} True when never checked or a day passed.
 */
export function expiryCheckDue(store, nowMs = Date.now()) {
    const last = Number(readSetting(store, SETTING_LAST_EXPIRY));
    return !Number.isFinite(last) || last <= 0 || nowMs - last >= EXPIRY_CHECK_INTERVAL_MS;
}

/**
 * Run the own-account ADV expiry check if due (or forced),
 * persist the verdict, and alert the owner on warn/alert.
 *
 * @param {object} opts
 * @param {object} opts.suki - Baileys socket.
 * @param {object} opts.store - Bot store.
 * @param {(text: string) => Promise<void>} [opts.notify] - Owner alert sink.
 * @param {boolean} [opts.force] - Run even when not due.
 * @param {Function} [opts.checkAdv] - checkAdvDeviceList override for tests.
 * @param {number} [opts.nowMs] - Current epoch ms.
 * @returns {Promise<object>} Outcome; `skipped` when not due.
 */
export async function runDailyExpiryCheck(opts) {
    const nowMs = opts.nowMs ?? Date.now();
    if (!opts.force && !expiryCheckDue(opts.store, nowMs)) {
        return { skipped: true, lastVerdict: readJsonSetting(opts.store, SETTING_EXPIRY_VERDICT) };
    }
    const checkAdv = opts.checkAdv
        ?? (await import('./adv.js')).checkAdvDeviceList;
    const result = await checkAdv(opts.suki, undefined, opts.store);
    const verdict = expiryVerdict(result, Math.floor(nowMs / 1000));
    const record = { at: nowMs, ...verdict };
    writeSetting(opts.store, SETTING_LAST_EXPIRY, String(nowMs));
    writeSetting(opts.store, SETTING_EXPIRY_VERDICT, JSON.stringify(record));
    if (verdict.level !== 'ok' && opts.notify) {
        await opts.notify([
            `Peringatan device-list (${verdict.level}):`,
            ...verdict.reasons.map((reason) => `- ${reason}`),
            'Cek manual dengan .adv, status perawatan dengan .devmaint.',
        ].join('\n')).catch(() => {});
    }
    return { skipped: false, result, verdict: record };
}

/**
 * Record that device notifications may have been missed, so
 * the next open resyncs stored device lists. The earliest
 * mark wins; later marks only add to the count.
 *
 * @param {object} store - Bot store.
 * @param {string} reason - Why sync is pending.
 * @param {number} [nowMs] - Current epoch ms.
 * @returns {object} The pending record.
 */
export function markPendingDeviceSync(store, reason, nowMs = Date.now()) {
    const existing = readJsonSetting(store, SETTING_PENDING_SYNC);
    const record = existing?.since
        ? { ...existing, marks: (existing.marks ?? 1) + 1, lastReason: reason }
        : { since: nowMs, marks: 1, reason };
    writeSetting(store, SETTING_PENDING_SYNC, JSON.stringify(record));
    return record;
}

/**
 * @param {object} store - Bot store.
 * @returns {object | undefined} Pending sync record, if any.
 */
export function readPendingDeviceSync(store) {
    return readJsonSetting(store, SETTING_PENDING_SYNC);
}

/**
 * User JIDs worth a device resync: every stored device-list
 * user whose domain is provable. The stored record keeps
 * only the user part, so the domain comes from that user's
 * session row ids (`user[_domainType].device`) or from the
 * bot store's LID mapping; ambiguous users are skipped,
 * never guessed.
 *
 * @param {object} opts
 * @param {object} opts.keys - Signal key store with list/listIds.
 * @param {object} [opts.store] - Bot store for LID lookups.
 * @param {string[]} [opts.ownUsers] - Own user parts to skip.
 * @param {number} [opts.cap] - Maximum users to return.
 * @returns {Promise<{jids: string[], stored: number, ambiguous: number, capped: boolean}>} Targets.
 */
export async function deviceSyncTargets(opts) {
    const cap = opts.cap ?? MAX_SYNC_USERS;
    const own = new Set(opts.ownUsers ?? []);
    const storedUsers = [];
    if (typeof opts.keys?.listIds === 'function') {
        for await (const id of opts.keys.listIds('device-list')) {
            storedUsers.push(String(id));
        }
    }
    const serverByUser = new Map();
    if (typeof opts.keys?.listIds === 'function') {
        for await (const id of opts.keys.listIds('session')) {
            const match = /^([^._]+)(?:_(\d+))?\.\d+(?:_status)?$/.exec(String(id));
            if (!match) {
                continue;
            }
            const server = DOMAIN_SERVERS[Number(match[2] ?? 0)];
            if (server && !serverByUser.has(match[1])) {
                serverByUser.set(match[1], server);
            }
        }
    }
    const jids = [];
    let ambiguous = 0;
    for (const user of storedUsers) {
        if (own.has(user)) {
            continue;
        }
        let server = serverByUser.get(user);
        if (!server && opts.store) {
            if (opts.store.getPNForLID?.(`${user}@lid`)) {
                server = 'lid';
            } else if (opts.store.getLIDForPN?.(`${user}@s.whatsapp.net`)) {
                server = 's.whatsapp.net';
            }
        }
        if (!server) {
            ambiguous += 1;
            continue;
        }
        if (jids.length < cap) {
            jids.push(`${user}@${server}`);
        }
    }
    return {
        jids,
        stored: storedUsers.length,
        ambiguous,
        capped: storedUsers.length - ambiguous > cap,
    };
}

/**
 * Resync stored device lists through Baileys' own USync
 * fetch (cache off), which rewrites the stored record and
 * the in-memory cache. Clears the pending mark only when
 * the fetch succeeds.
 *
 * @param {object} opts
 * @param {object} opts.suki - Baileys socket with getUSyncDevices.
 * @param {object} opts.keys - Signal key store.
 * @param {object} opts.store - Bot store.
 * @param {boolean} [opts.force] - Sync even with nothing pending.
 * @param {number} [opts.nowMs] - Current epoch ms.
 * @returns {Promise<object>} Outcome; `skipped` with a reason.
 */
export async function runPendingDeviceSync(opts) {
    const nowMs = opts.nowMs ?? Date.now();
    const pending = readPendingDeviceSync(opts.store);
    if (!pending && !opts.force) {
        return { skipped: true, reason: 'tidak ada sync tertunda' };
    }
    const lastSync = Number(readSetting(opts.store, SETTING_LAST_SYNC));
    if (!opts.force && Number.isFinite(lastSync) && nowMs - lastSync < SYNC_MIN_INTERVAL_MS) {
        return { skipped: true, reason: 'sync terakhir belum 10 menit', pending };
    }
    const ownUsers = [opts.suki?.user?.id, opts.suki?.user?.lid]
        .filter(Boolean)
        .map((jid) => String(jid).split('@')[0].split(':')[0]);
    const targets = await deviceSyncTargets({
        keys: opts.keys,
        store: opts.store,
        ownUsers,
    });
    let devices = 0;
    for (let index = 0; index < targets.jids.length; index += 50) {
        const batch = targets.jids.slice(index, index + 50);
        const fetched = await opts.suki.getUSyncDevices(batch, false, false);
        devices += fetched?.length ?? 0;
    }
    writeSetting(opts.store, SETTING_PENDING_SYNC, undefined);
    writeSetting(opts.store, SETTING_LAST_SYNC, String(nowMs));
    return {
        skipped: false,
        pending,
        users: targets.jids.length,
        devices,
        stored: targets.stored,
        ambiguous: targets.ambiguous,
        capped: targets.capped,
    };
}

/**
 * Classify one stored session row. Only `corrupt` rows are
 * provably unusable: not native bytes and not a legacy
 * record with a usable entry. Closed-only legacy records
 * still decrypt old messages and native bytes cannot be
 * verified without libsignal's deserializer, so both are
 * always kept. Pure.
 *
 * @param {*} value - Stored session value.
 * @returns {{kind: string, reason: string}} Classification.
 */
export function classifySessionRow(value) {
    if (value === null || value === undefined) {
        return { kind: 'corrupt', reason: 'row kosong' };
    }
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
        const length = value.byteLength ?? value.length ?? 0;
        return length > 0
            ? { kind: 'native', reason: `${length} byte native, tidak diverifikasi` }
            : { kind: 'corrupt', reason: 'byte native kosong' };
    }
    if (typeof value === 'object' && !Array.isArray(value) && '_sessions' in value) {
        const entries = Object.values(value._sessions ?? {});
        const usable = entries.filter((entry) => entry
            && (typeof entry.registrationId === 'number'
                || typeof value.registrationId === 'number')
            && entry.currentRatchet);
        if (!entries.length) {
            return { kind: 'corrupt', reason: 'record legacy tanpa sesi' };
        }
        if (!usable.length) {
            return { kind: 'corrupt', reason: 'tidak ada entry legacy yang bisa dipakai' };
        }
        const open = usable.some((entry) => entry.indexInfo?.closed === -1);
        return open
            ? { kind: 'open', reason: 'sesi legacy terbuka' }
            : { kind: 'closed', reason: 'sesi legacy tertutup, masih bisa dekripsi pesan lama' };
    }
    return { kind: 'corrupt', reason: `bentuk tidak dikenal (${Array.isArray(value) ? 'array' : typeof value})` };
}

/**
 * Scan stored session rows; dry-run unless `apply` is set.
 * Apply re-reads and re-classifies each candidate right
 * before deleting, skips the bot's own users, and caps the
 * batch, so a row that became live is never removed.
 *
 * @param {object} opts
 * @param {object} opts.keys - Signal key store with list/get/set.
 * @param {boolean} [opts.apply] - Delete corrupt rows.
 * @param {string[]} [opts.ownUsers] - Own user parts to skip.
 * @param {number} [opts.cap] - Maximum deletions per apply.
 * @returns {Promise<object>} Counts plus corrupt row details.
 */
export async function cleanupCorruptSessions(opts) {
    const own = new Set(opts.ownUsers ?? []);
    const counts = { total: 0, open: 0, closed: 0, native: 0, corrupt: 0 };
    const corrupt = [];
    if (typeof opts.keys?.list === 'function') {
        for await (const [id, value] of opts.keys.list('session')) {
            counts.total += 1;
            const verdict = classifySessionRow(value);
            counts[verdict.kind] += 1;
            if (verdict.kind === 'corrupt') {
                corrupt.push({ id: String(id), reason: verdict.reason });
            }
        }
    }
    let deleted = 0;
    let skippedOwn = 0;
    if (opts.apply && corrupt.length) {
        const cap = opts.cap ?? MAX_CLEAN_DELETE;
        const updates = {};
        for (const row of corrupt.slice(0, cap)) {
            const user = row.id.split(/[._]/)[0];
            if (own.has(user)) {
                skippedOwn += 1;
                continue;
            }
            const fresh = await opts.keys.get('session', [row.id]);
            if (!(row.id in fresh) || classifySessionRow(fresh[row.id]).kind !== 'corrupt') {
                continue;
            }
            updates[row.id] = null;
        }
        deleted = Object.keys(updates).length;
        if (deleted) {
            await opts.keys.set({ session: updates });
        }
    }
    return {
        counts,
        corrupt,
        applied: Boolean(opts.apply),
        deleted,
        skippedOwn,
        capped: corrupt.length > (opts.cap ?? MAX_CLEAN_DELETE),
    };
}

/**
 * Status snapshot for the owner command.
 *
 * @param {object} store - Bot store.
 * @returns {object} Last check, verdict, pending, last sync.
 */
export function deviceMaintenanceStatus(store) {
    return {
        lastExpiryCheckAt: Number(readSetting(store, SETTING_LAST_EXPIRY)) || undefined,
        expiryVerdict: readJsonSetting(store, SETTING_EXPIRY_VERDICT),
        pendingSync: readPendingDeviceSync(store),
        lastSyncAt: Number(readSetting(store, SETTING_LAST_SYNC)) || undefined,
    };
}

/**
 * Background wiring: mark pending on close, resync and run
 * the daily check on open, and re-check expiry every six
 * hours while open. Failures are logged and dropped; the
 * pending mark and due check survive for the next open.
 *
 * @param {object} opts
 * @param {object} opts.suki - Baileys socket.
 * @param {object} opts.keys - Signal key store.
 * @param {object} opts.store - Bot store.
 * @param {import('pino').Logger} [opts.logger]
 * @param {(text: string) => Promise<void>} [opts.notify] - Owner alert sink.
 * @param {boolean} [opts.enabled] - Default true.
 * @returns {{attach: () => void}} Handle.
 */
export function createDeviceMaintenance(opts) {
    const log = opts.logger?.child({ module: 'device-maintenance' });
    let open = false;
    let running = false;

    async function runDue() {
        if (!open || running) {
            return;
        }
        running = true;
        try {
            const sync = await runPendingDeviceSync(opts);
            if (!sync.skipped) {
                log?.info({ users: sync.users, devices: sync.devices, ambiguous: sync.ambiguous },
                    'pending device-list resync done');
            }
            const expiry = await runDailyExpiryCheck(opts);
            if (!expiry.skipped) {
                log?.info({ level: expiry.verdict.level }, 'daily device-list expiry check done');
            }
        } catch (error) {
            log?.warn({ err: error }, 'device maintenance failed; will retry on next open');
        } finally {
            running = false;
        }
    }

    function attach() {
        if (opts.enabled === false || typeof opts.suki?.ev?.on !== 'function') {
            return;
        }
        opts.suki.ev.on('connection.update', (update) => {
            if (update?.connection === 'close') {
                open = false;
                markPendingDeviceSync(opts.store, 'connection closed');
            } else if (update?.connection === 'open') {
                open = true;
                void runDue();
            }
        });
        const timer = setInterval(() => void runDue(), 6 * 60 * 60 * 1000);
        timer.unref?.();
    }

    return { attach };
}
