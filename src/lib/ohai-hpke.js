/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    createCipheriv,
    createDecipheriv,
    createHash,
    createHmac,
    createPrivateKey,
    createPublicKey,
    diffieHellman,
    generateKeyPairSync,
    randomBytes,
} from 'node:crypto';

/**
 * OHAI HPKE primitives exactly as WA Web ships them
 * (wa-diff modules Hpke, KemX25519HkdfSha256, KdfHkdfSha256,
 * AeadAes128Gcm, AeadChaPoly, getHpkeFromConfigIds): RFC 9180
 * base mode, DHKEM(X25519, HKDF-SHA256) id 0x0020, HKDF-SHA256
 * id 0x0001, AES-128-GCM id 0x0001 or ChaCha20Poly1305 id
 * 0x0003. Baileys 7.2.4 exports no HPKE and its hkdf() has a
 * fixed salt/info shape, so the labeled extract/expand here is
 * the proven gap; everything else is node:crypto.
 *
 * The gateway key config comes from MEX
 * (WAWebFetchOHAIKeyConfigJob): persisted query
 * WAWebFetchOHAIKeyConfigJobQuery id 29366514836329275 with
 * empty variables, reading xwa2_ohai_configurations.ohai_configs
 * and keeping the config with the latest expiration_date, the
 * same reduce WA Web runs. public_key is hex
 * (WAWebOHAIKeyConfigProvider parses it with WAHex.parseHex).
 * Fetching the config sends no OHAI request; sealing a real
 * gateway request is not attempted here.
 */

export const OHAI_CONFIG_QUERY_ID = '29366514836329275';
export const HPKE_KEM_ID = 32;
export const HPKE_KDF_ID = 1;
export const HPKE_AEAD_AES128_GCM = 1;
export const HPKE_AEAD_CHACHA20_POLY1305 = 3;

const AEAD_PARAMS = {
    [HPKE_AEAD_AES128_GCM]: { name: 'aes-128-gcm', keyBytes: 16, nonceBytes: 12 },
    [HPKE_AEAD_CHACHA20_POLY1305]: { name: 'chacha20-poly1305', keyBytes: 32, nonceBytes: 12 },
};

function concat(...parts) {
    return Buffer.concat(parts.map((part) => Buffer.from(part)));
}

function i2osp(value, length) {
    const out = Buffer.alloc(length);
    let rest = value;
    for (let index = length - 1; index >= 0 && rest > 0; index -= 1) {
        out[index] = rest % 256;
        rest = Math.floor(rest / 256);
    }
    return out;
}

function suiteId(kemId, kdfId, aeadId) {
    return concat(Buffer.from('HPKE'), i2osp(kemId, 2), i2osp(kdfId, 2), i2osp(aeadId, 2));
}

function kemSuiteId(kemId) {
    return concat(Buffer.from('KEM'), i2osp(kemId, 2));
}

function hmacSha256(key, data) {
    return createHmac('sha256', key.length === 0 ? Buffer.alloc(32) : key).update(data).digest();
}

function labeledExtract(salt, label, ikm, suite) {
    return hmacSha256(salt, concat(Buffer.from('HPKE-v1'), suite, Buffer.from(label), ikm));
}

function labeledExpand(prk, label, info, length, suite) {
    const labeledInfo = concat(i2osp(length, 2), Buffer.from('HPKE-v1'), suite, Buffer.from(label), info);
    const blocks = [];
    let previous = Buffer.alloc(0);
    let produced = 0;
    for (let counter = 1; produced < length; counter += 1) {
        previous = hmacSha256(prk, concat(previous, labeledInfo, Buffer.from([counter])));
        blocks.push(previous);
        produced += previous.length;
    }
    return concat(...blocks).subarray(0, length);
}

function x25519PublicRaw(publicKey) {
    return Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
}

function x25519PrivateRaw(privateKey) {
    return Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url');
}

function x25519PublicFromRaw(raw) {
    return createPublicKey({
        key: { kty: 'OKP', crv: 'X25519', x: Buffer.from(raw).toString('base64url') },
        format: 'jwk',
    });
}

function x25519PrivateFromRaw(raw, publicRaw) {
    return createPrivateKey({
        key: {
            kty: 'OKP',
            crv: 'X25519',
            x: Buffer.from(publicRaw).toString('base64url'),
            d: Buffer.from(raw).toString('base64url'),
        },
        format: 'jwk',
    });
}

/**
 * @returns {{ publicKey: Buffer, privateKey: Buffer }} Raw 32-byte X25519 key pair.
 */
export function generateHpkeKeyPair() {
    const { publicKey, privateKey } = generateKeyPairSync('x25519');
    return { publicKey: x25519PublicRaw(publicKey), privateKey: x25519PrivateRaw(privateKey) };
}

function dhkemSharedSecret(dh, enc, recipientPublicKey) {
    const suite = kemSuiteId(HPKE_KEM_ID);
    const eaePrk = labeledExtract(Buffer.alloc(0), 'eae_prk', dh, suite);
    return labeledExpand(eaePrk, 'shared_secret', concat(enc, recipientPublicKey), 32, suite);
}

function keySchedule(sharedSecret, info, aeadId) {
    const aead = AEAD_PARAMS[aeadId];
    const suite = suiteId(HPKE_KEM_ID, HPKE_KDF_ID, aeadId);
    const pskIdHash = labeledExtract(Buffer.alloc(0), 'psk_id_hash', Buffer.alloc(0), suite);
    const infoHash = labeledExtract(Buffer.alloc(0), 'info_hash', info, suite);
    const context = concat(Buffer.from([0]), pskIdHash, infoHash);
    const secret = labeledExtract(sharedSecret, 'secret', Buffer.alloc(0), suite);
    return {
        key: labeledExpand(secret, 'key', context, aead.keyBytes, suite),
        baseNonce: labeledExpand(secret, 'base_nonce', context, aead.nonceBytes, suite),
        exporterSecret: labeledExpand(secret, 'exp', context, 32, suite),
        suite,
        seq: 0,
    };
}

function nonceFor(ctx) {
    const nonce = Buffer.from(ctx.baseNonce);
    const seqBytes = i2osp(ctx.seq, nonce.length);
    for (let index = 0; index < nonce.length; index += 1) {
        nonce[index] ^= seqBytes[index];
    }
    return nonce;
}

function aeadSeal(aeadId, key, nonce, aad, plaintext) {
    const cipher = createCipheriv(AEAD_PARAMS[aeadId].name, key, nonce, { authTagLength: 16 });
    cipher.setAAD(aad);
    return concat(cipher.update(plaintext), cipher.final(), cipher.getAuthTag());
}

function aeadOpen(aeadId, key, nonce, aad, ciphertext) {
    const decipher = createDecipheriv(AEAD_PARAMS[aeadId].name, key, nonce, { authTagLength: 16 });
    decipher.setAAD(aad);
    decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
    return concat(decipher.update(ciphertext.subarray(0, ciphertext.length - 16)), decipher.final());
}

/**
 * Seal one message to a recipient public key, base mode.
 *
 * @param {object} options
 * @param {number} options.aeadId - 1 for AES-128-GCM, 3 for ChaCha20Poly1305.
 * @param {Uint8Array} options.recipientPublicKey - Raw 32-byte X25519 public key.
 * @param {Uint8Array} [options.info] - HPKE info string bytes.
 * @param {Uint8Array} [options.aad] - Additional authenticated data.
 * @param {Uint8Array} options.plaintext
 * @returns {{ enc: Buffer, ciphertext: Buffer, exporter: Buffer }} Encapsulated key, ciphertext with tag, exporter secret sample.
 */
export function hpkeSeal({ aeadId, recipientPublicKey, info = Buffer.alloc(0), aad = Buffer.alloc(0), plaintext }) {
    if (!AEAD_PARAMS[aeadId]) {
        throw new Error(`unsupported HPKE AEAD id ${aeadId}`);
    }
    const ephemeral = generateKeyPairSync('x25519');
    const enc = x25519PublicRaw(ephemeral.publicKey);
    const dh = diffieHellman({
        privateKey: ephemeral.privateKey,
        publicKey: x25519PublicFromRaw(recipientPublicKey),
    });
    const ctx = keySchedule(dhkemSharedSecret(dh, enc, recipientPublicKey), info, aeadId);
    return {
        enc,
        ciphertext: aeadSeal(aeadId, ctx.key, nonceFor(ctx), aad, plaintext),
        exporter: labeledExpand(ctx.exporterSecret, 'sec', Buffer.alloc(0), 32, ctx.suite),
    };
}

/**
 * Open one base-mode HPKE message.
 *
 * @param {object} options
 * @param {number} options.aeadId - 1 for AES-128-GCM, 3 for ChaCha20Poly1305.
 * @param {Uint8Array} options.enc - Encapsulated key from the sender.
 * @param {Uint8Array} options.recipientPrivateKey - Raw 32-byte X25519 private key.
 * @param {Uint8Array} options.recipientPublicKey - Matching raw public key.
 * @param {Uint8Array} [options.info]
 * @param {Uint8Array} [options.aad]
 * @param {Uint8Array} options.ciphertext
 * @returns {{ plaintext: Buffer, exporter: Buffer }}
 */
export function hpkeOpen({ aeadId, enc, recipientPrivateKey, recipientPublicKey, info = Buffer.alloc(0), aad = Buffer.alloc(0), ciphertext }) {
    if (!AEAD_PARAMS[aeadId]) {
        throw new Error(`unsupported HPKE AEAD id ${aeadId}`);
    }
    const dh = diffieHellman({
        privateKey: x25519PrivateFromRaw(recipientPrivateKey, recipientPublicKey),
        publicKey: x25519PublicFromRaw(enc),
    });
    const ctx = keySchedule(dhkemSharedSecret(dh, enc, recipientPublicKey), info, aeadId);
    return {
        plaintext: aeadOpen(aeadId, ctx.key, nonceFor(ctx), aad, ciphertext),
        exporter: labeledExpand(ctx.exporterSecret, 'sec', Buffer.alloc(0), 32, ctx.suite),
    };
}

/**
 * Local roundtrip for both AEADs WA Web can negotiate: seal to
 * a fresh key pair, open with the private key, reject a
 * tampered ciphertext, and check both sides derive the same
 * exporter secret. No key material leaves this module.
 *
 * @returns {Array<object>} Per-AEAD verdicts.
 */
export function hpkeSelfTest() {
    return [HPKE_AEAD_AES128_GCM, HPKE_AEAD_CHACHA20_POLY1305].map((aeadId) => {
        const recipient = generateHpkeKeyPair();
        const info = Buffer.from('message/bhttp request');
        const aad = Buffer.from('itsuki-ohai-self-test');
        const plaintext = randomBytes(64);
        const sealed = hpkeSeal({ aeadId, recipientPublicKey: recipient.publicKey, info, aad, plaintext });
        const opened = hpkeOpen({
            aeadId,
            enc: sealed.enc,
            recipientPrivateKey: recipient.privateKey,
            recipientPublicKey: recipient.publicKey,
            info,
            aad,
            ciphertext: sealed.ciphertext,
        });
        const tampered = Buffer.from(sealed.ciphertext);
        tampered[0] ^= 1;
        let tamperRejected = false;
        try {
            hpkeOpen({
                aeadId,
                enc: sealed.enc,
                recipientPrivateKey: recipient.privateKey,
                recipientPublicKey: recipient.publicKey,
                info,
                aad,
                ciphertext: tampered,
            });
        } catch {
            tamperRejected = true;
        }
        return {
            aeadId,
            aeadName: aeadId === HPKE_AEAD_AES128_GCM ? 'AES-128-GCM' : 'ChaCha20Poly1305',
            encBytes: sealed.enc.length,
            ciphertextBytes: sealed.ciphertext.length,
            roundtripOk: opened.plaintext.equals(plaintext),
            tamperRejected,
            exporterMatch: opened.exporter.equals(sealed.exporter),
        };
    });
}

/**
 * Fetch the OHAI gateway key config through MEX with the exact
 * persisted query WA Web uses. Reports metadata only; the
 * public key itself is reduced to size and fingerprint.
 *
 * @param {object} suki - Baileys socket.
 * @returns {Promise<object>} Config metadata, or a parse verdict when the reply is not JSON.
 */
export async function fetchOhaiKeyConfig(suki) {
    const result = await suki.query({
        tag: 'iq',
        attrs: {
            id: suki.generateMessageTag(),
            type: 'get',
            to: '@s.whatsapp.net',
            xmlns: 'w:mex',
        },
        content: [{
            tag: 'query',
            attrs: { query_id: OHAI_CONFIG_QUERY_ID },
            content: Buffer.from(JSON.stringify({ variables: {} })),
        }],
    });
    const node = result.content?.find((child) => child.tag === 'result');
    const body = node?.content;
    const bytes = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''));
    let parsed;
    try {
        parsed = JSON.parse(bytes.toString('utf8'));
    } catch {
        return { ok: false, reason: 'non-json', replyBytes: bytes.length, replyHeadHex: bytes.subarray(0, 16).toString('hex') };
    }
    const configs = parsed?.data?.xwa2_ohai_configurations?.ohai_configs
        ?? parsed?.xwa2_ohai_configurations?.ohai_configs;
    if (!Array.isArray(configs) || configs.length === 0) {
        return { ok: false, reason: 'no-configs', replyBytes: bytes.length };
    }
    let best;
    for (const config of configs) {
        const expiration = Number.parseInt(config.expiration_date, 10);
        const updated = Number.parseInt(config.last_updated_time, 10);
        if (!Number.isSafeInteger(expiration) || !Number.isSafeInteger(updated)) {
            continue;
        }
        if (best && best.expirationDate > expiration) {
            continue;
        }
        best = {
            aeadId: config.aead_id,
            kdfId: config.kdf_id,
            kemId: config.kem_id,
            keyId: config.key_id,
            expirationDate: expiration,
            lastUpdatedTime: updated,
            publicKeyHex: config.public_key,
        };
    }
    if (!best) {
        return { ok: false, reason: 'no-valid-config', configCount: configs.length };
    }
    const publicKey = /^[0-9a-fA-F]+$/.test(String(best.publicKeyHex ?? ''))
        ? Buffer.from(best.publicKeyHex, 'hex')
        : Buffer.alloc(0);
    return {
        ok: true,
        configCount: configs.length,
        aeadId: best.aeadId,
        kdfId: best.kdfId,
        kemId: best.kemId,
        keyId: best.keyId,
        expirationDate: best.expirationDate,
        lastUpdatedTime: best.lastUpdatedTime,
        publicKeyBytes: publicKey.length,
        publicKeyFingerprint: publicKey.length > 0
            ? createHash('sha256').update(publicKey).digest('hex').slice(0, 16)
            : undefined,
        idsSupported: best.kemId === HPKE_KEM_ID && best.kdfId === HPKE_KDF_ID && Boolean(AEAD_PARAMS[best.aeadId]),
    };
}
