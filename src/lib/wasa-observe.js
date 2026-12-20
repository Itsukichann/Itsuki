/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Passive WASA root-secret observation over app-state sync.
 *
 * Baileys 7.2.4 has no WASA handling at all, checked in the
 * 7.2.4 tree: no `wasa`/`rootSecret` symbol in lib or the
 * protococktail proto, and processSyncAction sends every
 * unknown action to a debug log ('unprocessable update')
 * with no event emitted, so nothing reaches the bot through
 * the event bus. The decrypted index is a JSON string whose
 * first element names the action, and that survives proto
 * decoding even when the value shape is unknown to the
 * shipped proto, so detection keys on the index name.
 *
 * This module fetches a fresh snapshot per collection the
 * capture-only way (iq w:sync:app:state, Baileys
 * extractSyncdPatches plus decodeSyncdSnapshot/
 * decodeSyncdPatch, the same route syncd-mutation-health
 * uses), scans decoded mutations for the wasa_root_secret
 * index, and records metadata only: collection, operation,
 * index arity, action timestamp, and value field names with
 * types and byte/string lengths. Secret values are never
 * stored, logged, fingerprinted, or replied, nothing is
 * applied, and no version or LT-hash state is saved.
 *
 * msmsg recovery stays off: no parent-secret shape (which
 * field carries the secret, what it parents, how a message
 * secret derives from it) is proven by Baileys or by any
 * sighting yet, so a sighting only earns metadata. The
 * field-shape metadata recorded here is the evidence a
 * later, proven recovery design would be built from.
 */

export const WASA_ROOT_SECRET_ACTION = 'wasa_root_secret';
export const WASA_COLLECTIONS = [
    'regular',
    'regular_low',
    'regular_high',
    'critical_block',
    'critical_unblock_low',
];

const OBSERVATIONS_SETTING = 'wasa-root-secret-observations';
const OBSERVATIONS_MAX = 100;
const MAX_FIELD_DEPTH = 2;

function numberOf(value) {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    if (typeof value === 'bigint') {
        return Number(value);
    }
    if (value && typeof value === 'object' && typeof value.toNumber === 'function') {
        const converted = value.toNumber();
        return Number.isFinite(converted) ? converted : undefined;
    }
    return undefined;
}

function describeFields(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > MAX_FIELD_DEPTH) {
        return [];
    }
    const fields = [];
    for (const [name, entry] of Object.entries(value)) {
        if (entry === null || entry === undefined) {
            continue;
        }
        if (entry instanceof Uint8Array || entry instanceof ArrayBuffer) {
            fields.push({ name, type: 'bytes', bytes: entry.byteLength });
        } else if (typeof entry === 'string') {
            fields.push({ name, type: 'string', length: entry.length });
        } else if (Array.isArray(entry)) {
            fields.push({ name, type: 'array', count: entry.length });
        } else if (typeof entry === 'object') {
            const nested = describeFields(entry, depth + 1);
            fields.push(nested.length
                ? { name, type: 'object', fields: nested }
                : { name, type: 'object' });
        } else {
            fields.push({ name, type: typeof entry });
        }
    }
    return fields;
}

/**
 * Metadata for one decoded mutation when it is a WASA
 * root-secret action, else undefined. Detection is the
 * index name first, then any value field naming wasa, so a
 * renamed index still surfaces. Pure; values never copied.
 *
 * @param {object} mutation - { syncAction, index, operation }.
 * @param {string} [collection] - Syncd collection name.
 * @returns {object | undefined} Sighting metadata.
 */
export function describeWasaMutation(mutation, collection) {
    const index = Array.isArray(mutation?.index) ? mutation.index : [];
    const value = mutation?.syncAction?.value;
    const valueFields = describeFields(value);
    const byIndex = String(index[0] ?? '') === WASA_ROOT_SECRET_ACTION;
    const byField = valueFields.some((field) => /wasa/i.test(field.name));
    if (!byIndex && !byField) {
        return undefined;
    }
    return {
        collection,
        detectedBy: byIndex ? 'index' : 'value-field',
        operation: mutation.operation === 1 ? 'remove' : mutation.operation === 0 ? 'set' : 'unknown',
        indexArity: index.length,
        timestamp: numberOf(value?.timestamp),
        valueFields,
    };
}

/**
 * Scan decoded mutations for WASA sightings. Pure.
 *
 * @param {object[]} mutations - Decoded mutations.
 * @param {string} [collection] - Syncd collection name.
 * @returns {object[]} Sightings, metadata only.
 */
export function scanWasaMutations(mutations, collection) {
    const sightings = [];
    for (const mutation of mutations ?? []) {
        const sighting = describeWasaMutation(mutation, collection);
        if (sighting) {
            sightings.push(sighting);
        }
    }
    return sightings;
}

/**
 * Whether msmsg recovery may run for a sighting. It may
 * not: the parent-secret shape is unproven, so observation
 * is the only permitted outcome until a sighting plus a
 * verified derivation say otherwise.
 *
 * @param {object} [sighting] - describeWasaMutation result.
 * @returns {{proven: boolean, recovery: string, reasons: string[]}} Verdict.
 */
export function assessWasaRecovery(sighting) {
    const reasons = [
        'bentuk parent-secret belum terbukti (field pembawa secret, relasi parent, derivasi msmsg belum diketahui)',
        'Baileys 7.2.4 tidak punya handler wasa_root_secret dan proto tidak mengenal field-nya',
    ];
    if (!sighting) {
        reasons.push('belum ada sighting sama sekali di companion ini');
    }
    return { proven: false, recovery: 'observe-only', reasons };
}

async function fetchCollectionPage(suki, collection, baileys) {
    const reply = await suki.query({
        tag: 'iq',
        attrs: { to: 's.whatsapp.net', xmlns: 'w:sync:app:state', type: 'set' },
        content: [{
            tag: 'sync',
            attrs: {},
            content: [{
                tag: 'collection',
                attrs: { name: collection, version: '0', return_snapshot: 'true' },
            }],
        }],
    });
    let host;
    try {
        host = typeof suki.getMediaHost === 'function' ? suki.getMediaHost() : undefined;
    } catch {
        host = undefined;
    }
    const pages = await baileys.extractSyncdPatches(reply, {}, host);
    return pages?.[collection];
}

async function observeCollection(suki, collection, baileys) {
    const page = await fetchCollectionPage(suki, collection, baileys);
    if (!page) {
        return { collection, absent: true, decoded: 0, sightings: [] };
    }
    const getKey = async (id) => {
        const keys = await suki.authState.keys.get('app-state-sync-key', [id]);
        return keys?.[id];
    };
    const sightings = [];
    let decoded = 0;
    const onMutation = (mutation) => {
        decoded += 1;
        const sighting = describeWasaMutation(mutation, collection);
        if (sighting) {
            sightings.push(sighting);
        }
    };
    const quietLogger = {
        warn: () => {},
        info: () => {},
        debug: () => {},
        trace: () => {},
        error: () => {},
        child: () => quietLogger,
    };
    let state;
    if (page.snapshot) {
        const result = await baileys.decodeSyncdSnapshot(
            collection,
            page.snapshot,
            getKey,
            undefined,
            true,
            quietLogger,
        );
        state = result.state;
        for (const mutation of Object.values(result.mutationMap ?? {})) {
            onMutation(mutation);
        }
    } else {
        state = baileys.newLTHashState();
    }
    for (const patch of page.patches ?? []) {
        const result = await baileys.decodeSyncdPatch(
            patch,
            collection,
            state,
            getKey,
            onMutation,
            true,
        );
        state = { ...result, version: numberOf(patch.version?.version) ?? state.version };
    }
    return {
        collection,
        absent: false,
        hasSnapshot: !!page.snapshot,
        snapshotVersion: numberOf(page.snapshot?.version?.version),
        decoded,
        hasMorePatches: !!page.hasMorePatches,
        sightings,
    };
}

/**
 * Capture-only WASA scan of the given collections. Nothing
 * is applied or saved; sightings carry metadata only.
 *
 * @param {object} suki - Baileys socket.
 * @param {string[]} [collections] - Default all five.
 * @returns {Promise<object[]>} One report per collection.
 */
export async function observeWasaRootSecret(suki, collections = WASA_COLLECTIONS) {
    const baileys = await import('@whiskeysockets/baileys');
    const reports = [];
    for (const collection of collections) {
        try {
            reports.push(await observeCollection(suki, collection, baileys));
        } catch (error) {
            reports.push({
                collection,
                decoded: 0,
                sightings: [],
                missingKey: baileys.isMissingKeyError?.(error) === true
                    || /failed to find key/.test(error?.message ?? ''),
                error: error?.message ?? String(error),
            });
        }
    }
    return reports;
}

function readObservations(store) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(OBSERVATIONS_SETTING) ?? '[]');
        return Array.isArray(parsed) ? parsed.filter((entry) => entry && typeof entry === 'object') : [];
    } catch {
        return [];
    }
}

/**
 * Append sightings to the store ring. Metadata only; the
 * sighting shape itself carries no secret value.
 *
 * @param {object} store - Bot store facade.
 * @param {object[]} sightings - describeWasaMutation results.
 * @returns {number} Sightings recorded.
 */
export function recordWasaObservations(store, sightings) {
    if (!sightings?.length) {
        return 0;
    }
    const entries = readObservations(store);
    for (const sighting of sightings) {
        entries.push({ at: Date.now(), ...sighting });
    }
    try {
        store?.setSetting?.(OBSERVATIONS_SETTING, JSON.stringify(entries.slice(-OBSERVATIONS_MAX)));
        return sightings.length;
    } catch {
        return 0;
    }
}

/**
 * Newest-first recorded WASA observations.
 *
 * @param {object} store - Bot store facade.
 * @param {number} [limit] - Maximum entries to return.
 * @returns {object[]} Observations, newest first.
 */
export function listWasaObservations(store, limit = 20) {
    return readObservations(store).slice(-Math.max(1, limit)).reverse();
}

/**
 * In-memory mock self-test: a wasa_root_secret mutation
 * with secret bytes is detected by index, and neither the
 * secret nor its encodings appear anywhere in the output.
 *
 * @returns {{ok: boolean, checks: string[]}} Result.
 */
export function wasaMockSelfTest() {
    const checks = [];
    const secret = Buffer.from('mock-root-secret-bytes-0123456789ab');
    const mutations = [
        {
            index: ['mute', '628123@s.whatsapp.net'],
            operation: 0,
            syncAction: { value: { timestamp: 1700000000, muteAction: { muted: true } } },
        },
        {
            index: [WASA_ROOT_SECRET_ACTION, 'parent-ref'],
            operation: 0,
            syncAction: {
                value: {
                    timestamp: 1700000100,
                    wasaRootSecret: { secret, version: 3, note: 'mock' },
                },
            },
        },
    ];
    const sightings = scanWasaMutations(mutations, 'regular');
    const serialized = JSON.stringify(sightings);
    const leaked = serialized.includes(secret.toString('hex'))
        || serialized.includes(secret.toString('base64'))
        || serialized.includes(secret.toString('utf8'))
        || serialized.includes('parent-ref');
    checks.push(`sighting terdeteksi: ${sightings.length} (deteksi ${sightings[0]?.detectedBy ?? '-'}, arity ${sightings[0]?.indexArity ?? '-'})`);
    checks.push(`nilai secret bocor ke output: ${leaked}`);
    checks.push(`recovery: ${assessWasaRecovery(sightings[0]).recovery}`);
    const ok = sightings.length === 1
        && sightings[0].detectedBy === 'index'
        && sightings[0].indexArity === 2
        && !leaked
        && assessWasaRecovery(sightings[0]).proven === false;
    return { ok, checks };
}
