/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Alternative-HKDF fallback for media decrypt. Baileys 7.2.4
 * getMediaKeys derives iv/cipherKey/macKey from
 * hkdf(mediaKey, 112, { info: hkdfInfoKey(type) }) and the
 * download path fails closed when the trailing 10-byte
 * HMAC-SHA256 does not verify, even when the bytes were
 * encrypted under a neighbouring info domain (the domains
 * hkdf-domains.js catalogues). This tries the primary info
 * first, then alternatives, and accepts a candidate only
 * when its MAC verifies in full and, when an expected
 * plaintext SHA-256 is given, the decrypted hash matches.
 * Nothing is returned on a MAC-only guess, and key material
 * never leaves this module.
 */

export const MEDIA_MAC_LENGTH = 10;

const INFO_BY_TYPE = {
    image: 'WhatsApp Image Keys',
    video: 'WhatsApp Video Keys',
    gif: 'WhatsApp Video Keys',
    ptv: 'WhatsApp Video Keys',
    audio: 'WhatsApp Audio Keys',
    ptt: 'WhatsApp Audio Keys',
    document: 'WhatsApp Document Keys',
    sticker: 'WhatsApp Image Keys',
    product: 'WhatsApp Image Keys',
    'biz-cover-photo': 'WhatsApp Image Keys',
    'thumbnail-document': 'WhatsApp Document Thumbnail Keys',
    'thumbnail-image': 'WhatsApp Image Thumbnail Keys',
    'thumbnail-video': 'WhatsApp Video Thumbnail Keys',
    'thumbnail-link': 'WhatsApp Link Thumbnail Keys',
    'md-msg-hist': 'WhatsApp History Keys',
    'md-app-state': 'WhatsApp App State Keys',
    'payment-bg-image': 'WhatsApp Payment Background Keys',
    'music-artwork': 'WhatsApp Music Artwork Keys',
    'group-history': 'Group History',
    'sticker-pack': 'WhatsApp Sticker Pack Keys',
    'thumbnail-sticker-pack': 'WhatsApp Sticker Pack Thumbnail Keys',
    'ads-image': 'ads-image',
    'ads-video': 'ads-video',
};

/**
 * Ordered info candidates: primary first, then alternatives.
 *
 * @param {string} type - Declared media type.
 * @param {string[]} [extra] - Extra info strings to try last.
 * @returns {string[]} Unique info strings in try order.
 */
export function hkdfInfoCandidates(type, extra = []) {
    const primary = INFO_BY_TYPE[type];
    const all = [primary, ...Object.values(INFO_BY_TYPE), ...extra];
    return [...new Set(all.filter((info) => typeof info === 'string' && info))];
}

function deriveKeys(hkdf, mediaKey, info) {
    const expanded = Buffer.from(hkdf(mediaKey, 112, { info }));
    return {
        iv: expanded.subarray(0, 16),
        cipherKey: expanded.subarray(16, 48),
        macKey: expanded.subarray(48, 80),
    };
}

function tryDecrypt(hkdf, mediaKey, encrypted, info, expectedSha256) {
    const { iv, cipherKey, macKey } = deriveKeys(hkdf, mediaKey, info);
    const ciphertext = encrypted.subarray(0, -MEDIA_MAC_LENGTH);
    const declaredMac = encrypted.subarray(-MEDIA_MAC_LENGTH);
    const computedMac = createHmac('sha256', macKey)
        .update(iv)
        .update(ciphertext)
        .digest()
        .subarray(0, MEDIA_MAC_LENGTH);
    if (!timingSafeEqual(computedMac, declaredMac)) {
        return undefined;
    }
    let plaintext;
    try {
        const decipher = createDecipheriv('aes-256-cbc', cipherKey, iv);
        plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch {
        return undefined;
    }
    if (expectedSha256) {
        const digest = createHash('sha256').update(plaintext).digest();
        const expected = Buffer.from(expectedSha256);
        if (digest.length !== expected.length || !timingSafeEqual(digest, expected)) {
            return undefined;
        }
    }
    return plaintext;
}

/**
 * Decrypt media bytes, falling back across HKDF info domains.
 *
 * @param {object} input - Media key, encrypted bytes, type.
 * @param {Function} [input.hkdf] - Baileys hkdf (injected for tests).
 * @returns {Promise<object>} Plaintext and the info that verified.
 */
export async function decryptMediaWithHkdfFallback({ mediaKey, encrypted, type, expectedSha256, extraInfos, hkdf }) {
    if (!(mediaKey instanceof Uint8Array) || mediaKey.length === 0) {
        throw new Error('media key kosong');
    }
    const bytes = Buffer.from(encrypted ?? []);
    if (bytes.length <= MEDIA_MAC_LENGTH) {
        throw new Error('byte media terenkripsi terlalu pendek');
    }
    const derive = hkdf ?? (await import('@whiskeysockets/baileys')).hkdf;
    const candidates = hkdfInfoCandidates(type, extraInfos);
    for (const [index, info] of candidates.entries()) {
        const plaintext = tryDecrypt(derive, Buffer.from(mediaKey), bytes, info, expectedSha256);
        if (plaintext) {
            return { plaintext, infoUsed: info, fallback: index > 0, tried: index + 1 };
        }
    }
    throw new Error(`tidak ada domain HKDF yang MAC-nya cocok (${candidates.length} dicoba)`);
}

/**
 * Self-test: encrypt under an alternative domain, recover it.
 *
 * @param {Function} [hkdf] - Baileys hkdf (injected for tests).
 * @returns {Promise<object>} Verdict without key material.
 */
export async function hkdfFallbackSelfTest(hkdf) {
    const derive = hkdf ?? (await import('@whiskeysockets/baileys')).hkdf;
    const { createCipheriv } = await import('node:crypto');
    const mediaKey = randomBytes(32);
    const plaintext = Buffer.from('itsuki-hkdf-fallback-self-test');
    const altInfo = INFO_BY_TYPE.document;
    const { iv, cipherKey, macKey } = deriveKeys(derive, mediaKey, altInfo);
    const cipher = createCipheriv('aes-256-cbc', cipherKey, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const mac = createHmac('sha256', macKey).update(iv).update(ciphertext)
        .digest().subarray(0, MEDIA_MAC_LENGTH);
    const result = await decryptMediaWithHkdfFallback({
        mediaKey,
        encrypted: Buffer.concat([ciphertext, mac]),
        type: 'image',
        expectedSha256: createHash('sha256').update(plaintext).digest(),
        hkdf: derive,
    });
    return {
        ok: result.plaintext.equals(plaintext),
        infoUsed: result.infoUsed,
        fallback: result.fallback,
        tried: result.tried,
    };
}
