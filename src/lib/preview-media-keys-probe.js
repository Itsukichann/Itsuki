/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Preview media-key probe.
 *
 * WA Web's WAWebCryptoMediaTypeInfo returns undefined for the
 * preview type (the same branch as biz-cover-photo and
 * native_flow): no media keys are derived for a preview, so
 * any code that fabricates an HKDF info string for it would
 * decrypt with the wrong keys or fail MAC. Encrypted server
 * thumbnails are the opposite case: they reuse the message
 * mediaKey under a thumbnail-* info string, which Baileys
 * checked first already maps (thumbnail-image/video/document/
 * link) and downloadContentFromMessage already decrypts.
 *
 * This probe classifies each preview-carrying type by what
 * the installed Baileys hkdfInfoKey actually returns, flags
 * fabricated info strings for no-key types, and mock-derives
 * keys with a throwaway mediaKey only where an info string
 * legitimately exists. No real mediaKey is read or shown.
 */

export const PREVIEW_KEY_TYPES = [
    { type: 'preview', expectation: 'no-keys', note: 'WA Web mengembalikan undefined' },
    { type: 'biz-cover-photo', expectation: 'no-keys', note: 'WA Web mengembalikan undefined' },
    { type: 'native_flow', expectation: 'no-keys', note: 'WA Web mengembalikan undefined' },
    { type: 'thumbnail-image', expectation: 'encrypted', note: 'thumbnail server imageMessage' },
    { type: 'thumbnail-video', expectation: 'encrypted', note: 'thumbnail server videoMessage' },
    { type: 'thumbnail-document', expectation: 'encrypted', note: 'thumbnail server documentMessage' },
    { type: 'thumbnail-link', expectation: 'encrypted', note: 'thumbnail link preview' },
    { type: 'thumbnail-sticker-pack', expectation: 'encrypted', note: 'thumbnail sticker pack' },
];

async function loadHkdfInfoKey(injected) {
    if (typeof injected === 'function') {
        return injected;
    }
    const baileys = await import('@whiskeysockets/baileys');
    return baileys.hkdfInfoKey;
}

function infoVerdict(hkdfInfoKey, type) {
    try {
        const info = hkdfInfoKey(type);
        if (typeof info !== 'string' || info.includes('undefined') || info === 'WhatsApp  Keys') {
            return { info: undefined, fabricated: false };
        }
        return { info, fabricated: true };
    } catch {
        return { info: undefined, fabricated: false };
    }
}

function mockRoundtrip(info) {
    const mediaKey = randomBytes(32);
    const expanded = Buffer.from(hkdfSync('sha256', mediaKey, Buffer.alloc(0), info, 112));
    const iv = expanded.subarray(0, 16);
    const cipherKey = expanded.subarray(16, 48);
    const plaintext = Buffer.from('itsuki-preview-key-probe');
    const cipher = createCipheriv('aes-256-gcm', cipherKey, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const decipher = createDecipheriv('aes-256-gcm', cipherKey, iv);
    decipher.setAuthTag(cipher.getAuthTag());
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.equals(plaintext);
}

/**
 * Probe preview media-key derivation against Baileys.
 *
 * @param {Function} [hkdfInfoKey] - Injectable for mocks.
 * @returns {Promise<object[]>} Per-type verdicts.
 */
export async function probePreviewMediaKeys(hkdfInfoKey) {
    const resolve = await loadHkdfInfoKey(hkdfInfoKey);
    return PREVIEW_KEY_TYPES.map((entry) => {
        const { info } = infoVerdict(resolve, entry.type);
        const verdict = entry.expectation === 'no-keys'
            ? (info === undefined ? 'no-keys-ok' : 'fabricated-info')
            : (info === undefined ? 'missing-info' : 'encrypted-ok');
        return {
            ...entry,
            info,
            verdict,
            roundtripOk: info !== undefined && entry.expectation === 'encrypted'
                ? mockRoundtrip(info)
                : undefined,
        };
    });
}

/**
 * Shape-only verdict for one received media body carrying a
 * preview: whether an encrypted thumbnail can be decrypted
 * at all, without exposing key or path values.
 *
 * @param {object} body - Media message body.
 * @returns {object} Presence/length metadata and verdict.
 */
export function previewBodyVerdict(body) {
    const mediaKeyLength = body?.mediaKey?.length ?? 0;
    const hasThumbnailPath = Boolean(body?.thumbnailDirectPath);
    const hasInlineThumbnail = Boolean(body?.jpegThumbnail?.length);
    let verdict = 'no-preview';
    if (hasThumbnailPath && mediaKeyLength === 32) {
        verdict = 'encrypted-thumbnail-decryptable';
    } else if (hasThumbnailPath) {
        verdict = 'plain-thumbnail-fetch';
    } else if (hasInlineThumbnail) {
        verdict = 'inline-thumbnail-only';
    }
    return {
        verdict,
        mediaKeyLength,
        hasThumbnailPath,
        hasInlineThumbnail,
        thumbnailEncSha256Length: body?.thumbnailEncSha256?.length ?? 0,
        thumbnailSha256Length: body?.thumbnailSha256?.length ?? 0,
    };
}

/**
 * Mock self-test with a fake hkdfInfoKey table.
 *
 * @returns {Promise<{ok: boolean, checks: string[]}>} Result.
 */
export async function previewMediaKeysMockSelfTest() {
    const table = {
        'thumbnail-image': 'WhatsApp Image Thumbnail Keys',
        'thumbnail-video': 'WhatsApp Video Thumbnail Keys',
        'thumbnail-document': 'WhatsApp Document Thumbnail Keys',
        'thumbnail-link': 'WhatsApp Link Thumbnail Keys',
        'biz-cover-photo': 'WhatsApp Image Keys',
    };
    const fake = (type) => {
        if (!(type in table)) {
            throw new Error('unmapped');
        }
        return table[type];
    };
    const results = await probePreviewMediaKeys(fake);
    const byType = Object.fromEntries(results.map((entry) => [entry.type, entry]));
    const body = previewBodyVerdict({
        mediaKey: Buffer.alloc(32),
        thumbnailDirectPath: '/v/t62.7118-24/example',
        thumbnailEncSha256: Buffer.alloc(32),
    });
    const checks = [
        `preview: ${byType.preview.verdict}`,
        `biz-cover-photo: ${byType['biz-cover-photo'].verdict} (${byType['biz-cover-photo'].info})`,
        `thumbnail-image: ${byType['thumbnail-image'].verdict}, roundtrip ${byType['thumbnail-image'].roundtripOk}`,
        `thumbnail-sticker-pack: ${byType['thumbnail-sticker-pack'].verdict}`,
        `body verdict: ${body.verdict}`,
    ];
    const ok = byType.preview.verdict === 'no-keys-ok'
        && byType['biz-cover-photo'].verdict === 'fabricated-info'
        && byType['thumbnail-image'].roundtripOk === true
        && byType['thumbnail-sticker-pack'].verdict === 'missing-info'
        && body.verdict === 'encrypted-thumbnail-decryptable';
    return { ok, checks };
}
