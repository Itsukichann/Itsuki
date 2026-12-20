/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * App-state MAC shadow-observe. Baileys 7.2.4 chat-utils
 * already validates value/index/patch/snapshot MACs inside
 * decodeSyncdMutations, decodeSyncdPatch, and
 * decodeSyncdSnapshot when validateMacs is true, but the live
 * sync path consumes the result immediately. This fetches one
 * collection snapshot the same read-only way
 * syncd-mutation-health does, then decodes a copy twice in
 * shadow: once with MAC validation and once without. The
 * decoded-count gap is the number of records MAC validation
 * rejected; nothing is applied, no LT-hash state is saved,
 * and record values, index plaintext, and MAC bytes never
 * leave this module.
 */

export const SHADOW_COLLECTIONS = [
    'regular',
    'regular_low',
    'regular_high',
    'critical_block',
    'critical_unblock_low',
];

function numberOf(value) {
    const number = Number(value?.low ?? value);
    return Number.isFinite(number) ? number : undefined;
}

/**
 * Structural MAC shape of snapshot records, no key needed.
 *
 * @param {object[]} records - Syncd records.
 * @returns {object} Counts of well-formed and malformed records.
 */
export function macShapeOf(records) {
    let wellFormed = 0;
    let malformed = 0;
    for (const record of records ?? []) {
        const index = record?.index?.blob;
        const value = record?.value?.blob;
        const ok = index instanceof Uint8Array && index.length === 32
            && value instanceof Uint8Array && value.length > 32
            && record?.keyId?.id instanceof Uint8Array;
        if (ok) {
            wellFormed += 1;
        } else {
            malformed += 1;
        }
    }
    return { records: (records ?? []).length, wellFormed, malformed };
}

/**
 * Shadow-decode one fetched page with and without MAC checks.
 *
 * @param {object} baileys - Baileys module (injected for tests).
 * @param {string} collection - Collection name.
 * @param {object} page - extractSyncdPatches page.
 * @param {Function} getKey - App-state sync key lookup.
 * @returns {Promise<object>} Shadow verdict, metadata only.
 */
export async function shadowDecodePage(baileys, collection, page, getKey) {
    const snapshot = page?.snapshot;
    const report = {
        collection,
        absent: !page,
        hasSnapshot: !!snapshot,
        snapshotVersion: numberOf(snapshot?.version?.version),
        shape: macShapeOf(snapshot?.records),
        patches: (page?.patches ?? []).length,
        decodedWithMac: undefined,
        decodedWithoutMac: undefined,
        macRejected: undefined,
        snapshotMac: 'tidak ada snapshot',
        missingKey: false,
        error: undefined,
    };
    if (!snapshot) {
        return report;
    }
    const warnings = [];
    const captureLogger = {
        warn: (fields, message) => warnings.push(String(message ?? fields?.msg ?? 'warn')),
        info: () => {},
        debug: () => {},
        trace: () => {},
        error: () => {},
        child: () => captureLogger,
    };
    try {
        const withMac = await baileys.decodeSyncdSnapshot(
            collection, snapshot, getKey, undefined, true, captureLogger);
        report.decodedWithMac = Object.keys(withMac.mutationMap ?? {}).length;
        report.snapshotMac = warnings.some((warning) => /LTHash verification failed/i.test(warning))
            ? 'TIDAK cocok (LT hash hitung ulang beda dari snapshot MAC)'
            : 'cocok';
    } catch (error) {
        report.missingKey = baileys.isMissingKeyError?.(error) === true
            || /failed to find key/.test(error?.message ?? '');
        report.error = error?.message ?? String(error);
        report.snapshotMac = report.missingKey ? 'kunci hilang, MAC tidak bisa diverifikasi' : 'error';
        return report;
    }
    try {
        const withoutMac = await baileys.decodeSyncdSnapshot(
            collection, snapshot, getKey, undefined, false, captureLogger);
        report.decodedWithoutMac = Object.keys(withoutMac.mutationMap ?? {}).length;
        report.macRejected = Math.max(0, report.decodedWithoutMac - report.decodedWithMac);
    } catch (error) {
        report.error = error?.message ?? String(error);
    }
    return report;
}

/**
 * Fetch one collection and shadow-observe its MACs.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} [collection] - Collection name.
 * @returns {Promise<object>} Shadow verdict.
 */
export async function shadowObserveAppStateMac(suki, collection = 'regular_low') {
    if (!SHADOW_COLLECTIONS.includes(collection)) {
        throw new Error(`collection tidak dikenal: ${collection}`);
    }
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
    const baileys = await import('@whiskeysockets/baileys');
    let host;
    try {
        host = suki.getMediaHost?.();
    } catch {
        host = undefined;
    }
    const pages = await baileys.extractSyncdPatches(reply, {}, host);
    const getKey = async (id) => {
        const keys = await suki.authState.keys.get('app-state-sync-key', [id]);
        return keys?.[id];
    };
    return shadowDecodePage(baileys, collection, pages?.[collection], getKey);
}
