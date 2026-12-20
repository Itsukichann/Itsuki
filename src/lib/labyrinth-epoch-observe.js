/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Labyrinth epoch metadata observe, read-only. Baileys 7.2.4
 * checked first: no Labyrinth/epoch API or proto helper is
 * exposed to this bot, and no stanza shape for it is proven
 * in this tree, so nothing is requested from the server.
 * This module scans a payload already in hand for
 * labyrinth/epoch/backup-shaped fields and reports names,
 * types, and a numeric epoch when present; byte fields are
 * reported by length only, never by value.
 */

const FIELD_PATTERN = /(labyrinth|epoch|backup|e2ee.*key|key.*epoch)/i;

function walk(value, depth, seen, path, visit) {
    if (!value || typeof value !== 'object' || depth > 10 || seen.has(value)) {
        return;
    }
    seen.add(value);
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
        return;
    }
    for (const [key, child] of Object.entries(value)) {
        const childPath = path ? `${path}.${key}` : key;
        if (FIELD_PATTERN.test(key)) {
            visit(childPath, key, child);
        }
        walk(child, depth + 1, seen, childPath, visit);
    }
}

function describe(child) {
    if (Buffer.isBuffer(child) || child instanceof Uint8Array) {
        return { type: 'bytes', bytes: child.byteLength };
    }
    if (Array.isArray(child)) {
        return { type: 'array', count: child.length };
    }
    if (child && typeof child === 'object') {
        return { type: 'object', fields: Object.keys(child).length };
    }
    if (typeof child === 'string') {
        return { type: 'string', length: child.length };
    }
    return { type: typeof child };
}

/**
 * @param {object} payload - Message or metadata object in hand.
 * @returns {object} Observed Labyrinth/epoch metadata fields.
 */
export function observeLabyrinthEpoch(payload) {
    const fields = [];
    let epoch = null;
    walk(payload ?? {}, 0, new WeakSet(), '', (path, key, child) => {
        fields.push({ path, ...describe(child) });
        if (/epoch/i.test(key) && Number.isFinite(child)) {
            epoch = child;
        }
    });
    return {
        observed: fields.length > 0,
        epoch,
        fields: fields.slice(0, 30),
        note: 'Observasi metadata payload yang sudah ada; tidak ada request Labyrinth dikirim.',
    };
}

/**
 * @returns {{ok: boolean, checks: string[]}} Mock self-test result.
 */
export function labyrinthEpochMockSelfTest() {
    const checks = [];
    const seen = observeLabyrinthEpoch({
        labyrinth: { epoch: 42, backupKey: Buffer.alloc(32) },
        conversation: 'halo',
    });
    checks.push(`epoch=${seen.epoch},fields=${seen.fields.length}`);
    const leaked = JSON.stringify(seen).includes('backupKey":"');
    checks.push(`leaked=${leaked}`);
    const none = observeLabyrinthEpoch({ conversation: 'halo' });
    checks.push(`none=${none.observed}`);
    const ok = seen.epoch === 42 && seen.observed && !none.observed;
    return { ok, checks };
}
