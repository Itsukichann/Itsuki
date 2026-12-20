/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Redacted Signal DB dump, structure only. Baileys 7.2.4
 * checked first: authState.creds and authState.keys are the
 * access paths (prekey-health.js already reads creds ids),
 * but no redacted dump exists. This module walks an object
 * and emits field names, types, byte lengths, and counts
 * only: no string values, no key bytes, no hashes, and no
 * identifiers beyond small integer key ids. It never writes
 * to the auth state.
 */

const SAFE_ID_KEYS = new Set([
    'keyId',
    'nextPreKeyId',
    'firstUnuploadedPreKeyId',
    'signedPreKeyId',
]);

function describe(value, depth) {
    if (value === null || value === undefined) {
        return { type: String(value) };
    }
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
        return { type: 'bytes', bytes: value.byteLength };
    }
    if (Array.isArray(value)) {
        return { type: 'array', count: value.length };
    }
    if (typeof value === 'object') {
        if (depth >= 3) {
            return { type: 'object', fields: Object.keys(value).length };
        }
        const fields = {};
        for (const [key, child] of Object.entries(value)) {
            fields[key] = SAFE_ID_KEYS.has(key) && Number.isFinite(child)
                ? { type: 'id', value: child }
                : describe(child, depth + 1);
        }
        return { type: 'object', fields };
    }
    if (typeof value === 'string') {
        return { type: 'string', length: value.length };
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
        return { type: typeof value, present: true };
    }
    return { type: typeof value };
}

/**
 * @param {object} suki - Baileys socket.
 * @returns {object} Redacted structure of creds and key store.
 */
export function dumpSignalDbRedacted(suki) {
    const creds = suki?.authState?.creds;
    const keys = suki?.authState?.keys;
    return {
        creds: creds ? describe(creds, 0) : { type: 'absent' },
        keyStore: keys
            ? {
                type: 'object',
                methods: Object.keys(keys)
                    .filter((key) => typeof keys[key] === 'function')
                    .sort(),
                note: 'Isi kategori kunci tidak dienumerasi; hanya bentuk store.',
            }
            : { type: 'absent' },
        redacted: true,
        note: 'Nama field, tipe, panjang, dan count saja; tidak ada nilai secret.',
    };
}

/**
 * @returns {{ok: boolean, checks: string[]}} Mock self-test result.
 */
export function signalDbDumpMockSelfTest() {
    const dump = dumpSignalDbRedacted({
        authState: {
            creds: {
                noiseKey: { private: Buffer.alloc(32), public: Buffer.alloc(32) },
                signedPreKey: { keyId: 7, keyPair: { private: Buffer.alloc(32) } },
                nextPreKeyId: 99,
                me: { id: '628000@s.whatsapp.net', name: 'RAHASIA-NAMA' },
                advSecretKey: 'RAHASIA-STRING',
            },
            keys: { get: async () => ({}), set: async () => {} },
        },
    });
    const text = JSON.stringify(dump);
    const leaked = text.includes('RAHASIA') || text.includes('628000');
    const checks = [
        `leaked=${leaked}`,
        `signedPreKeyId=${dump.creds.fields.signedPreKey.fields.keyId.value}`,
        `noisePrivateBytes=${dump.creds.fields.noiseKey.fields.private.bytes}`,
        `keyMethods=${dump.keyStore.methods.join(',')}`,
    ];
    const ok = !leaked
        && dump.creds.fields.signedPreKey.fields.keyId.value === 7
        && dump.creds.fields.noiseKey.fields.private.bytes === 32;
    return { ok, checks };
}
