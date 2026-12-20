/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Sweep of provably empty Signal session rows, dry-run first.
 *
 * Baileys 7.2.4 facts this builds on, checked in the 7.2.4
 * tree: the SQLite auth store keeps `signal_keys.value` as
 * TEXT JSON with BufferJSON revival, `set` with a null value
 * deletes the row, and `list` passes through the cacheable
 * wrapper straight to SQLite, so a stored JSON null, a
 * 0-byte Buffer, or an empty string surfaces in `list` as
 * null, a zero-length Buffer, or ''. The cacheable `get`
 * filters null rows out as absent, so re-verification before
 * deletion must use a fresh `list` pass, never `get`: absent
 * and present-null are indistinguishable through `get`.
 * libsignal loads a session row as-is, so an empty row can
 * never decrypt or ratchet; it only shadows the address.
 *
 * Only those three proven-empty shapes are ever deleted.
 * Native bytes, legacy `{ _sessions }` records, and every
 * other shape (including corrupt-looking ones, which
 * .devmaint clean judges separately) are always kept.
 */

export const MAX_SWEEP_DELETE = 100;
const MAX_CANDIDATES_KEPT = 1000;

/**
 * Classify one stored session row by emptiness only. Pure.
 *
 * @param {*} value - Stored session value from keys.list.
 * @returns {{empty: boolean, kind: string}} Verdict.
 */
export function classifyEmptySessionRow(value) {
    if (value === null || value === undefined) {
        return { empty: true, kind: 'null' };
    }
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
        return value.byteLength === 0
            ? { empty: true, kind: 'zero-byte' }
            : { empty: false, kind: 'native' };
    }
    if (typeof value === 'string') {
        return value === ''
            ? { empty: true, kind: 'empty-string' }
            : { empty: false, kind: 'other' };
    }
    if (typeof value === 'object' && !Array.isArray(value)) {
        if (value.type === 'Buffer' && value.data === '') {
            return { empty: true, kind: 'zero-byte' };
        }
        if ('_sessions' in value) {
            return { empty: false, kind: 'legacy' };
        }
    }
    return { empty: false, kind: 'other' };
}

async function scanSessions(keys, onlyIds) {
    const counts = {
        total: 0,
        null: 0,
        zeroByte: 0,
        emptyString: 0,
        keptNative: 0,
        keptLegacy: 0,
        keptOther: 0,
    };
    const candidates = [];
    let candidatesTruncated = false;
    const verdicts = new Map();
    if (typeof keys?.list !== 'function') {
        throw new Error('key store tidak menyediakan list()');
    }
    for await (const [id, value] of keys.list('session')) {
        const rowId = String(id);
        const verdict = classifyEmptySessionRow(value);
        if (onlyIds) {
            if (onlyIds.has(rowId)) {
                verdicts.set(rowId, verdict);
            }
            continue;
        }
        counts.total += 1;
        if (verdict.empty) {
            if (verdict.kind === 'null') {
                counts.null += 1;
            } else if (verdict.kind === 'zero-byte') {
                counts.zeroByte += 1;
            } else {
                counts.emptyString += 1;
            }
            if (candidates.length < MAX_CANDIDATES_KEPT) {
                candidates.push({ id: rowId, kind: verdict.kind });
            } else {
                candidatesTruncated = true;
            }
        } else if (verdict.kind === 'native') {
            counts.keptNative += 1;
        } else if (verdict.kind === 'legacy') {
            counts.keptLegacy += 1;
        } else {
            counts.keptOther += 1;
        }
    }
    return { counts, candidates, candidatesTruncated, verdicts };
}

/**
 * Scan stored session rows for proven-empty ones. Read-only.
 *
 * @param {object} keys - Signal key store with list.
 * @returns {Promise<object>} Counts plus candidate row ids.
 */
export async function scanEmptySessions(keys) {
    const { counts, candidates, candidatesTruncated } = await scanSessions(keys);
    return { counts, candidates, candidatesTruncated };
}

/**
 * Dry-run unless `apply` is set. Apply re-scans with a fresh
 * list pass and deletes, in one set call, only candidates
 * still present and still proven empty; the bot's own users
 * are skipped and the batch is capped.
 *
 * @param {object} opts
 * @param {object} opts.keys - Signal key store with list/set.
 * @param {boolean} [opts.apply] - Delete proven-empty rows.
 * @param {string[]} [opts.ownUsers] - Own user parts to skip.
 * @param {number} [opts.cap] - Maximum deletions per apply.
 * @returns {Promise<object>} Counts, candidates, outcome.
 */
export async function sweepEmptySessions(opts) {
    const cap = opts.cap ?? MAX_SWEEP_DELETE;
    const own = new Set(opts.ownUsers ?? []);
    const { counts, candidates, candidatesTruncated } = await scanSessions(opts.keys);
    const outcome = {
        counts,
        candidates,
        candidatesTruncated,
        applied: Boolean(opts.apply),
        deleted: 0,
        skippedOwn: 0,
        skippedChanged: 0,
        capped: candidates.length > cap,
    };
    if (!opts.apply || candidates.length === 0) {
        return outcome;
    }
    const batch = [];
    for (const row of candidates.slice(0, cap)) {
        if (own.has(row.id.split(/[._]/)[0])) {
            outcome.skippedOwn += 1;
        } else {
            batch.push(row);
        }
    }
    if (batch.length === 0) {
        return outcome;
    }
    const { verdicts } = await scanSessions(opts.keys, new Set(batch.map((row) => row.id)));
    const updates = {};
    for (const row of batch) {
        if (verdicts.get(row.id)?.empty) {
            updates[row.id] = null;
        } else {
            outcome.skippedChanged += 1;
        }
    }
    outcome.deleted = Object.keys(updates).length;
    if (outcome.deleted > 0) {
        await opts.keys.set({ session: updates });
    }
    return outcome;
}

/**
 * In-memory mock self-test: dry-run deletes nothing, apply
 * deletes only null/0-byte/empty-string rows, and a row that
 * became a live session between scan and apply is kept.
 *
 * @returns {Promise<{ok: boolean, checks: string[]}>} Result.
 */
export async function sessionSweepMockSelfTest() {
    const checks = [];
    const rows = new Map([
        ['111.0', null],
        ['222.0', Buffer.alloc(0)],
        ['333.0', ''],
        ['444.0', Buffer.from([1, 2, 3])],
        ['555.0', { _sessions: { a: { registrationId: 1, currentRatchet: {} } } }],
        ['666.0', { bentuk: 'aneh' }],
        ['777.0', []],
        ['888.0', { type: 'Buffer', data: '' }],
    ]);
    let listCalls = 0;
    const keys = {
        async *list() {
            listCalls += 1;
            if (listCalls === 3) {
                rows.set('222.0', Buffer.from([9, 9, 9]));
            }
            for (const entry of rows) {
                yield entry;
            }
        },
        async set(data) {
            for (const [id, value] of Object.entries(data.session ?? {})) {
                if (value === null) {
                    rows.delete(id);
                } else {
                    rows.set(id, value);
                }
            }
        },
    };
    const dry = await sweepEmptySessions({ keys });
    checks.push(`dry-run: ${dry.candidates.length} kandidat, terhapus ${dry.deleted}, baris utuh ${rows.size === 8}`);
    const applied = await sweepEmptySessions({ keys, apply: true, ownUsers: ['111'] });
    const kept = [...rows.keys()].sort().join(',');
    checks.push(`apply: terhapus ${applied.deleted}, own dilewati ${applied.skippedOwn}, berubah dilewati ${applied.skippedChanged}`);
    checks.push(`baris tersisa: ${kept}`);
    const ok = dry.candidates.length === 4
        && dry.deleted === 0
        && applied.deleted === 2
        && applied.skippedOwn === 1
        && applied.skippedChanged === 1
        && kept === '111.0,222.0,444.0,555.0,666.0,777.0';
    return { ok, checks };
}
