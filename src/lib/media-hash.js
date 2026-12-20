/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Media hash verification against the hashes a media message
 * declares. Baileys 7.2.4 messages-media defines both:
 * fileSha256 is SHA-256 of the plaintext file, and
 * fileEncSha256 is SHA-256 of the encrypted file, meaning
 * AES-256-CBC ciphertext plus the 10-byte truncated
 * HMAC-SHA256(macKey, iv || ciphertext) appended after it.
 * Media keys come from Baileys' own exported getMediaKeys
 * (HKDF expansion to iv, cipherKey, macKey), so re-encrypting the
 * downloaded plaintext with the message mediaKey reproduces
 * the encrypted file byte for byte and its hash can be
 * checked without downloading the ciphertext again.
 */

import { createCipheriv, createHash, createHmac } from 'node:crypto';
import { getMediaKeys } from '@whiskeysockets/baileys';

function bytesOf(value) {
    if (!value) {
        return undefined;
    }
    if (value instanceof Uint8Array) {
        return Buffer.from(value);
    }
    if (typeof value === 'string') {
        return Buffer.from(value, 'base64');
    }
    if (Array.isArray(value.data)) {
        return Buffer.from(value.data);
    }
    return undefined;
}

function sha256(bytes) {
    return createHash('sha256').update(bytes).digest();
}

function matchOf(computed, declared) {
    if (!declared?.length) {
        return undefined;
    }
    return computed.length === declared.length && computed.equals(declared);
}

/**
 * @param {object} options
 * @param {Buffer} options.media - Downloaded plaintext bytes.
 * @param {string} [options.mediaType] - Baileys media type (image, video, audio, document, sticker).
 * @param {Uint8Array | string} [options.fileSha256] - Declared plaintext hash.
 * @param {Uint8Array | string} [options.fileEncSha256] - Declared encrypted-file hash.
 * @param {Uint8Array | string} [options.mediaKey] - Message media key.
 * @param {number} [options.fileLength] - Declared plaintext length.
 * @returns {Promise<object>} Computed hashes (base64) and match verdicts; a verdict is undefined when the message declares nothing to check against.
 */
export async function verifyMediaHashes({ media, mediaType, fileSha256, fileEncSha256, mediaKey, fileLength }) {
    const plainHash = sha256(media);
    const result = {
        byteLength: media.length,
        fileLengthMatch: fileLength === undefined ? undefined : media.length === fileLength,
        fileSha256: plainHash.toString('base64'),
        fileSha256Match: matchOf(plainHash, bytesOf(fileSha256)),
        fileEncSha256: undefined,
        fileEncSha256Match: undefined,
    };
    const key = bytesOf(mediaKey);
    if (!key?.length || !mediaType) {
        return result;
    }
    const { iv, cipherKey, macKey } = await getMediaKeys(key, mediaType);
    const cipher = createCipheriv('aes-256-cbc', cipherKey, iv);
    const ciphertext = Buffer.concat([cipher.update(media), cipher.final()]);
    const mac = createHmac('sha256', macKey).update(iv).update(ciphertext).digest().subarray(0, 10);
    const encHash = sha256(Buffer.concat([ciphertext, mac]));
    result.fileEncSha256 = encHash.toString('base64');
    result.fileEncSha256Match = matchOf(encHash, bytesOf(fileEncSha256));
    return result;
}
