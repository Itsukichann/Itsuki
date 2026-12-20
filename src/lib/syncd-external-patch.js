/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { hkdf, hkdfInfoKey, proto } from '@whiskeysockets/baileys';

/**
 * Syncd external-patch blob shape from WA Web
 * (wa-diff WAWebSyncdMMSUpload, WAWebSyncdNetCallbacksApi,
 * WAWebKmpExternalMutationUploader): when a patch exceeds the
 * inline mutation count or protobuf size, the encoded
 * SyncdMutations blob is uploaded through MMS as media type
 * md-app-state (encryptAndUpload), and the SyncdPatch carries
 * externalMutations { mediaKey, directPath, handle,
 * fileSizeBytes, fileSha256, fileEncSha256 } instead of inline
 * mutations, beside keyId, snapshotMac, patchMac, deviceIndex
 * (WAWebSyncdRequestEncode.encodeSyncdPatch). fileSha256 is
 * the plaintext blob hash, fileEncSha256 the encrypted blob
 * hash including the 10-byte HMAC trailer, the same media
 * encryption Baileys getMediaKeys derives (HKDF 112 bytes:
 * iv, cipherKey, macKey).
 *
 * This module only encodes and mock-roundtrips that shape. It
 * never uploads and never sends an app-state mutation; the
 * upload result fields are supplied by the caller.
 */

export const EXTERNAL_PATCH_MEDIA_TYPE = 'md-app-state';

const INLINE_COUNT_MIN = 100;
const INLINE_COUNT_MAX = 2000;
const PATCH_SIZE_MIN_KB = 10;
const PATCH_SIZE_MAX_KB = 100;

function sha256(bytes) {
    return createHash('sha256').update(bytes).digest();
}

function mediaKeys(mediaKey) {
    const info = hkdfInfoKey(EXTERNAL_PATCH_MEDIA_TYPE);
    if (!info) {
        throw new Error(`Baileys has no HKDF info for ${EXTERNAL_PATCH_MEDIA_TYPE}`);
    }
    const expanded = Buffer.from(hkdf(mediaKey, 112, { info }));
    return {
        info,
        iv: expanded.subarray(0, 16),
        cipherKey: expanded.subarray(16, 48),
        macKey: expanded.subarray(48, 80),
    };
}

/**
 * Encrypt a mutations blob the way MMS md-app-state upload
 * does: AES-256-CBC plus a 10-byte truncated
 * HMAC-SHA256(macKey, iv || ciphertext) trailer.
 *
 * @param {Uint8Array} blob - Encoded SyncdMutations bytes.
 * @param {Uint8Array} [mediaKey] - 32-byte media key; random when omitted.
 * @returns {{ mediaKey: Buffer, encrypted: Buffer, fileSha256: Buffer, fileEncSha256: Buffer, info: string }}
 */
export function encryptExternalPatchBlob(blob, mediaKey = randomBytes(32)) {
    const keys = mediaKeys(mediaKey);
    const cipher = createCipheriv('aes-256-cbc', keys.cipherKey, keys.iv);
    const ciphertext = Buffer.concat([cipher.update(blob), cipher.final()]);
    const trailer = createHmac('sha256', keys.macKey)
        .update(keys.iv)
        .update(ciphertext)
        .digest()
        .subarray(0, 10);
    const encrypted = Buffer.concat([ciphertext, trailer]);
    return {
        mediaKey: Buffer.from(mediaKey),
        encrypted,
        fileSha256: sha256(blob),
        fileEncSha256: sha256(encrypted),
        info: keys.info,
    };
}

/**
 * Decrypt an external-patch blob and verify its HMAC trailer.
 *
 * @param {Uint8Array} encrypted - Ciphertext plus 10-byte trailer.
 * @param {Uint8Array} mediaKey - 32-byte media key from the reference.
 * @returns {Buffer} Plaintext mutations blob.
 */
export function decryptExternalPatchBlob(encrypted, mediaKey) {
    const keys = mediaKeys(mediaKey);
    const body = Buffer.from(encrypted);
    const ciphertext = body.subarray(0, body.length - 10);
    const trailer = body.subarray(body.length - 10);
    const expected = createHmac('sha256', keys.macKey)
        .update(keys.iv)
        .update(ciphertext)
        .digest()
        .subarray(0, 10);
    if (!timingSafeEqual(trailer, expected)) {
        throw new Error('external patch HMAC trailer mismatch');
    }
    const decipher = createDecipheriv('aes-256-cbc', keys.cipherKey, keys.iv);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/**
 * Build the externalMutations reference exactly as
 * WAWebSyncdMMSUpload.buildExternalBlobReference does from an
 * MMS upload result and the plaintext blob.
 *
 * @param {object} upload - MMS upload result.
 * @param {string} upload.directPath
 * @param {string} upload.handle
 * @param {Uint8Array} upload.encFilehash - Encrypted blob SHA-256.
 * @param {Uint8Array} upload.mediaKey
 * @param {Uint8Array} blob - Plaintext mutations blob.
 * @returns {object} ExternalBlobReference fields.
 */
export function buildExternalBlobReference(upload, blob) {
    return {
        mediaKey: Buffer.from(upload.mediaKey),
        directPath: upload.directPath,
        handle: upload.handle,
        fileSizeBytes: blob.byteLength,
        fileSha256: sha256(blob),
        fileEncSha256: Buffer.from(upload.encFilehash),
    };
}

/**
 * Encode a SyncdPatch carrying an external mutations blob,
 * the WAWebSyncdMMSUpload.uploadPatch field set.
 *
 * @param {object} options
 * @param {Uint8Array} options.keyId - Raw sync key id bytes.
 * @param {object} options.externalMutations - From buildExternalBlobReference.
 * @param {Uint8Array} options.snapshotMac
 * @param {Uint8Array} options.patchMac
 * @param {number} options.deviceIndex
 * @returns {Buffer} Encoded SyncdPatch protobuf.
 */
export function encodeExternalPatch({ keyId, externalMutations, snapshotMac, patchMac, deviceIndex }) {
    return Buffer.from(proto.SyncdPatch.encode({
        keyId: { id: Buffer.from(keyId) },
        externalMutations,
        snapshotMac: Buffer.from(snapshotMac),
        patchMac: Buffer.from(patchMac),
        deviceIndex,
    }).finish());
}

/**
 * WA Web externalizes a patch when the mutation count exceeds
 * the inline limit (AB value clamped to 100..2000) or the
 * patch protobuf exceeds the size limit (AB value clamped to
 * 10..100 KB). The AB values themselves are not read here, so
 * verdicts are given against both clamp bounds.
 *
 * @param {number} mutationCount
 * @param {number} patchBytes
 * @returns {object} Threshold verdicts.
 */
export function externalPatchThresholds(mutationCount, patchBytes) {
    return {
        countAboveMin: mutationCount > INLINE_COUNT_MIN,
        countAboveMax: mutationCount > INLINE_COUNT_MAX,
        sizeAboveMin: patchBytes > PATCH_SIZE_MIN_KB * 1000,
        sizeAboveMax: patchBytes > PATCH_SIZE_MAX_KB * 1000,
    };
}

/**
 * Mock roundtrip only: a dummy mutations blob is encrypted,
 * referenced with a fake MMS upload result, encoded into a
 * SyncdPatch, decoded back, and decrypted. Nothing is
 * uploaded and no app-state mutation is sent.
 *
 * @returns {object} Verdicts and sizes, no key material.
 */
export function externalPatchSelfTest() {
    const blob = Buffer.from(proto.SyncdMutations.encode({ mutations: [] }).finish());
    const mockBlob = Buffer.concat([blob, randomBytes(256)]);
    const encrypted = encryptExternalPatchBlob(mockBlob);
    const reference = buildExternalBlobReference({
        directPath: '/mock/external-patch',
        handle: 'mock-handle',
        encFilehash: encrypted.fileEncSha256,
        mediaKey: encrypted.mediaKey,
    }, mockBlob);
    const patch = encodeExternalPatch({
        keyId: randomBytes(6),
        externalMutations: reference,
        snapshotMac: randomBytes(32),
        patchMac: randomBytes(32),
        deviceIndex: 1,
    });
    const decoded = proto.SyncdPatch.decode(patch);
    const decrypted = decryptExternalPatchBlob(encrypted.encrypted, encrypted.mediaKey);
    const tampered = Buffer.from(encrypted.encrypted);
    tampered[0] ^= 1;
    let tamperRejected = false;
    try {
        decryptExternalPatchBlob(tampered, encrypted.mediaKey);
    } catch {
        tamperRejected = true;
    }
    return {
        info: encrypted.info,
        blobBytes: mockBlob.length,
        encryptedBytes: encrypted.encrypted.length,
        patchBytes: patch.length,
        decryptOk: decrypted.equals(mockBlob),
        tamperRejected,
        referenceOk: decoded.externalMutations?.directPath === reference.directPath
            && Number(decoded.externalMutations?.fileSizeBytes) === mockBlob.length
            && Buffer.from(decoded.externalMutations?.fileSha256 ?? []).equals(reference.fileSha256)
            && Buffer.from(decoded.externalMutations?.fileEncSha256 ?? []).equals(reference.fileEncSha256),
        thresholds: externalPatchThresholds(1, patch.length),
    };
}
