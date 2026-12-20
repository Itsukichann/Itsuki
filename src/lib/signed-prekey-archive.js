/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Signed pre-key archive. WA Web keeps every signed pre-key in
 * its signed-prekey-store keyed by keyId (WAWebSchemaSignedPrekey:
 * keyId, keyPair, signature) and WALoadSignedPreKeyApi loads by
 * id, so a pkmsg built against the previous signed pre-key still
 * decrypts after rotation. Baileys 7.2.4 keeps only the current
 * one in creds: its libsignal store loadSignedPreKey returns
 * creds.signedPreKey when the id matches and undefined otherwise,
 * so an in-flight pkmsg to the old id fails after
 * rotateSignedPreKey. This module archives each signed pre-key
 * the bot sees into the bot store and serves old ids back
 * through a registry the postinstall patch consults (see
 * scripts/patch-fragments/signed-prekey-archive.md). Key
 * material is persisted and returned to the Signal store only;
 * it is never logged or reported, ids and counts only.
 */

export const SIGNED_PREKEY_ARCHIVE_GLOBAL = '__itsukiSignedPreKeyArchive';

function toBuffer(value) {
    if (!value) {
        return undefined;
    }
    if (typeof value === 'string') {
        return Buffer.from(value, 'base64');
    }
    if (Array.isArray(value.data)) {
        return Buffer.from(value.data);
    }
    return Buffer.from(value);
}

function isArchivable(signedPreKey) {
    const publicKey = toBuffer(signedPreKey?.keyPair?.public);
    const privateKey = toBuffer(signedPreKey?.keyPair?.private);
    const signature = toBuffer(signedPreKey?.signature);
    if (!Number.isInteger(signedPreKey?.keyId) || signedPreKey.keyId < 0
        || !publicKey || !privateKey || !signature) {
        return undefined;
    }
    if (![32, 33].includes(publicKey.length)
        || privateKey.length !== 32
        || signature.length !== 64) {
        return undefined;
    }
    return { publicKey, privateKey, signature };
}

/**
 * Archive one signed pre-key by id. Idempotent per id.
 *
 * @param {object} store - Bot store.
 * @param {object} signedPreKey - {keyId, keyPair: {public, private}, signature}.
 * @returns {boolean} True when stored.
 */
export function archiveSignedPreKey(store, signedPreKey) {
    const parts = isArchivable(signedPreKey);
    if (!parts || typeof store?.archiveSignedPreKey !== 'function') {
        return false;
    }
    return store.archiveSignedPreKey({
        keyId: signedPreKey.keyId,
        publicKey: parts.publicKey.toString('base64'),
        privateKey: parts.privateKey.toString('base64'),
        signature: parts.signature.toString('base64'),
    });
}

/**
 * Load a signed pre-key by id, Baileys loadSignedPreKey shape:
 * the current creds entry first, then the archive.
 *
 * @param {object} store - Bot store.
 * @param {object} [creds] - Baileys creds with the current signedPreKey.
 * @param {number} keyId - Requested signed pre-key id.
 * @returns {{keyPair: {public: Buffer, private: Buffer}, signature: Buffer} | undefined} Key pair and signature.
 */
export function loadArchivedSignedPreKey(store, creds, keyId) {
    const current = creds?.signedPreKey;
    if (current?.keyId === keyId && isArchivable(current)) {
        return {
            keyPair: {
                public: toBuffer(current.keyPair.public),
                private: toBuffer(current.keyPair.private),
            },
            signature: toBuffer(current.signature),
        };
    }
    const row = store?.getArchivedSignedPreKey?.(keyId);
    if (!row) {
        return undefined;
    }
    const loaded = {
        keyPair: {
            public: toBuffer(row.publicKey),
            private: toBuffer(row.privateKey),
        },
        signature: toBuffer(row.signature),
    };
    return isArchivable({ keyId, ...loaded }) ? loaded : undefined;
}

/**
 * Archive status, ids and counts only.
 *
 * @param {object} store - Bot store.
 * @param {object} [creds] - Baileys creds with the current signedPreKey.
 * @returns {{currentKeyId: number | undefined, archivedIds: number[], count: number}} Status.
 */
export function signedPreKeyArchiveStatus(store, creds) {
    const entries = store?.listArchivedSignedPreKeys?.() ?? [];
    return {
        currentKeyId: creds?.signedPreKey?.keyId,
        archivedIds: entries.map((entry) => entry.keyId),
        count: entries.length,
    };
}

/**
 * Create the archive handle and register it for the patched
 * Baileys loadSignedPreKey. Call seen() at startup and on every
 * creds.update: the pre-rotation key is archived while it is
 * current, and the post-rotation key is archived when the
 * update lands, so no rotation path needs its own hook.
 *
 * @param {object} options
 * @param {object} options.store - Bot store.
 * @param {object} options.creds - Live Baileys creds object.
 * @param {import('pino').Logger} [options.logger]
 * @returns {{seen: () => boolean, loadSignedPreKey: (keyId: number) => object | undefined, status: () => object}} Archive handle.
 */
export function createSignedPreKeyArchive({ store, creds, logger }) {
    const log = logger?.child({ module: 'signed-prekey-archive' });
    const handle = {
        seen() {
            const archived = archiveSignedPreKey(store, creds?.signedPreKey);
            if (archived) {
                log?.debug(
                    { keyId: creds.signedPreKey.keyId },
                    'signed pre-key archived',
                );
            }
            return archived;
        },
        loadSignedPreKey(keyId) {
            return loadArchivedSignedPreKey(store, creds, keyId);
        },
        status() {
            return signedPreKeyArchiveStatus(store, creds);
        },
    };
    globalThis[SIGNED_PREKEY_ARCHIVE_GLOBAL] = handle;
    handle.seen();
    return handle;
}
