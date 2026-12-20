/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Media integrity checks WA Web performs on download, which
 * Baileys 7.2.4 only partly covers: Baileys verifies the
 * trailing 10-byte HMAC on a full encrypted download and
 * supports range downloads, but it never checks the declared
 * plaintext hash, the streaming/scans sidecars, media property
 * shapes, or the link favicon. Those gaps are filled here with
 * Baileys' own getMediaKeys, getUrlFromDirectPath, and
 * downloadContentFromMessage; only the sidecar recomputation
 * (the same construction the bot's upload patch generates) and
 * the property validation are hand-built.
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
    downloadContentFromMessage,
    getMediaKeys,
    getUrlFromDirectPath,
} from '@whiskeysockets/baileys';
import { BotError } from './errors.js';

export const SIDECAR_CHUNK_BYTES = 65536;
export const SIDECAR_WINDOW_BYTES = 65552;
export const SIDECAR_MAC_BYTES = 10;

const HASH_FIELDS = [
    'fileSha256',
    'fileEncSha256',
    'thumbnailSha256',
    'thumbnailEncSha256',
];
const PATH_FIELDS = ['directPath', 'thumbnailDirectPath'];
const WRAPPER_FIELDS = [
    'ephemeralMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'documentWithCaptionMessage',
    'editedMessage',
];

/**
 * Normalize a protobuf byte field to a Buffer.
 *
 * @param {unknown} value - Uint8Array, base64 string, or {data} shape.
 * @returns {Buffer|undefined} Bytes, or undefined when absent/unreadable.
 */
export function mediaBytesOf(value) {
    if (!value) {
        return undefined;
    }
    if (value instanceof Uint8Array) {
        return Buffer.from(value);
    }
    if (typeof value === 'string') {
        return Buffer.from(value.replace('data:;base64,', ''), 'base64');
    }
    if (Array.isArray(value.data)) {
        return Buffer.from(value.data);
    }
    return undefined;
}

function unwrapContent(message) {
    let content = message;
    for (let depth = 0; depth < 5 && content && typeof content === 'object'; depth += 1) {
        const wrapper = WRAPPER_FIELDS.find((field) => content[field]?.message);
        if (!wrapper) {
            return content;
        }
        content = content[wrapper].message;
    }
    return content;
}

/**
 * Validate the media properties WA Web validates before a
 * download: mediaKey and declared hashes are exactly 32 bytes
 * when present, and a directPath carrying the placeholder
 * marker `0_0_0_.enc` is never a real upload. Absent fields
 * are not problems by themselves; newsletter media legitimately
 * has no mediaKey.
 *
 * @param {object} body - Media message body.
 * @returns {string[]} Problem descriptions; empty when valid.
 */
export function mediaPropertyProblems(body) {
    const problems = [];
    if (!body || typeof body !== 'object') {
        return ['media body missing'];
    }
    const mediaKey = mediaBytesOf(body.mediaKey);
    if (body.mediaKey && (!mediaKey || mediaKey.length !== 32)) {
        problems.push(`mediaKey must be 32 bytes, got ${mediaKey?.length ?? 'unreadable'}`);
    }
    for (const field of HASH_FIELDS) {
        const hash = mediaBytesOf(body[field]);
        if (body[field] && (!hash || hash.length !== 32)) {
            problems.push(`${field} must be 32 bytes, got ${hash?.length ?? 'unreadable'}`);
        }
    }
    for (const field of PATH_FIELDS) {
        const path = body[field];
        if (path === undefined || path === null || path === '') {
            continue;
        }
        if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) {
            problems.push(`${field} is not a valid directPath`);
        } else if (path.includes('0_0_0_.enc')) {
            problems.push(`${field} carries the 0_0_0_.enc placeholder marker`);
        }
    }
    return problems;
}

/**
 * @param {object} body - Media message body.
 * @throws {BotError} When a declared property is clearly invalid.
 */
export function assertMediaProperties(body) {
    const problems = mediaPropertyProblems(body);
    if (problems.length > 0) {
        throw new BotError(
            'media-invalid-properties',
            `Media properties invalid: ${problems.join('; ')}`,
        );
    }
}

/**
 * Enforce the declared plaintext hash. This is the only
 * integrity check available for unencrypted newsletter media,
 * and it also catches a wrong-key/wrong-type decrypt that
 * somehow passed the HMAC. An absent declaration is not a
 * failure; the caller decides whether that is acceptable.
 *
 * @param {Buffer} bytes - Downloaded plaintext.
 * @param {unknown} declared - Declared fileSha256/thumbnailSha256.
 * @returns {boolean} True when a hash was declared and matched.
 * @throws {BotError} PLAINTEXT_HASH_MISMATCH on mismatch.
 */
export function assertPlaintextHash(bytes, declared) {
    const expected = mediaBytesOf(declared);
    if (!expected?.length) {
        return false;
    }
    const actual = createHash('sha256').update(bytes).digest();
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
        throw new BotError(
            'media-plaintext-hash-mismatch',
            'PLAINTEXT_HASH_MISMATCH: downloaded media does not match the fileSha256 declared in the message',
        );
    }
    return true;
}

/**
 * Recompute a streaming sidecar over iv || ciphertext || mac,
 * mirroring the upload construction: each entry is the first
 * 10 bytes of HMAC-SHA256(macKey, window) where windows start
 * every 65536 bytes and span 65552 (a 16-byte overlap with the
 * previous block); a final partial window longer than the
 * 16-byte overlap gets its own entry.
 *
 * @param {Buffer} ivCipherMac - IV followed by ciphertext and trailing MAC.
 * @param {Buffer} macKey - From Baileys getMediaKeys.
 * @returns {Buffer} Concatenated 10-byte sidecar entries.
 */
export function computeStreamingSidecar(ivCipherMac, macKey) {
    const chunks = [];
    let offset = 0;
    while (ivCipherMac.length - offset >= SIDECAR_WINDOW_BYTES) {
        chunks.push(
            createHmac('sha256', macKey)
                .update(ivCipherMac.subarray(offset, offset + SIDECAR_WINDOW_BYTES))
                .digest()
                .subarray(0, SIDECAR_MAC_BYTES),
        );
        offset += SIDECAR_CHUNK_BYTES;
    }
    if (ivCipherMac.length - offset > 16) {
        chunks.push(
            createHmac('sha256', macKey)
                .update(ivCipherMac.subarray(offset))
                .digest()
                .subarray(0, SIDECAR_MAC_BYTES),
        );
    }
    return Buffer.concat(chunks);
}

function encryptedLengthOf(body) {
    const fileLength = typeof body?.fileLength === 'number'
        ? body.fileLength
        : body?.fileLength?.toNumber?.();
    if (!Number.isFinite(fileLength) || fileLength < 0) {
        return undefined;
    }
    return fileLength + (16 - (fileLength % 16)) + SIDECAR_MAC_BYTES;
}

/**
 * Fetch one byte range of an encrypted media file, refusing a
 * server that ignores Range on a large file.
 *
 * @param {string} url - Media URL.
 * @param {number} start - First byte offset.
 * @param {number} end - Last byte offset, inclusive.
 * @param {Function} fetchImpl - Fetch implementation.
 * @returns {Promise<Buffer>} Range bytes.
 */
export async function fetchMediaRange(url, start, end, fetchImpl) {
    const response = await fetchImpl(url, {
        headers: { Range: `bytes=${start}-${end}` },
        signal: AbortSignal.timeout(60000),
    });
    if (response.status !== 206 && response.status !== 200) {
        await response.body?.cancel?.().catch(() => {});
        throw new BotError('media-range-fetch', `Range fetch failed with status ${response.status}`);
    }
    const declaredLength = Number(response.headers?.get?.('content-length'));
    if (response.status === 200 && Number.isFinite(declaredLength)
        && declaredLength > (end - start + 1) * 2) {
        await response.body?.cancel?.().catch(() => {});
        throw new BotError('media-range-fetch', 'Server ignored the Range header for a large file');
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (response.status === 200) {
        return bytes.subarray(start, end + 1);
    }
    return bytes;
}

function sidecarEntry(declared, index) {
    return declared.subarray(index * SIDECAR_MAC_BYTES, (index + 1) * SIDECAR_MAC_BYTES);
}

function entryMatches(macKey, window, declared, index) {
    const computed = createHmac('sha256', macKey)
        .update(window)
        .digest()
        .subarray(0, SIDECAR_MAC_BYTES);
    const expected = sidecarEntry(declared, index);
    return expected.length === SIDECAR_MAC_BYTES && timingSafeEqual(computed, expected);
}

async function verifyStreamingRanges({ body, mediaType, url, fetchImpl }) {
    const declared = mediaBytesOf(body.streamingSidecar);
    const totalChunks = declared.length / SIDECAR_MAC_BYTES;
    const { iv, macKey } = await getMediaKeys(mediaBytesOf(body.mediaKey), mediaType);
    const encLength = encryptedLengthOf(body);
    const indexes = [...new Set([0, totalChunks - 1])];
    const checked = [];
    for (const index of indexes) {
        const windowStart = index * SIDECAR_CHUNK_BYTES;
        const cipherStart = Math.max(0, windowStart - 16);
        let cipherEnd = cipherStart + SIDECAR_WINDOW_BYTES - 1 - (index === 0 ? 16 : 0);
        if (encLength !== undefined) {
            cipherEnd = Math.min(cipherEnd, encLength - 1);
        }
        const fetched = await fetchMediaRange(url, cipherStart, cipherEnd, fetchImpl);
        const window = index === 0 ? Buffer.concat([iv, fetched]) : fetched;
        checked.push({ index, ok: entryMatches(macKey, window, declared, index), bytes: fetched.length });
    }
    return { kind: 'streaming', totalChunks, checked };
}

async function verifyScansRanges({ body, mediaType, url, fetchImpl, maxScans }) {
    const declared = mediaBytesOf(body.scansSidecar);
    const scanLengths = (body.scanLengths ?? []).map((value) => Number(value?.toNumber?.() ?? value));
    const totalChunks = declared.length / SIDECAR_MAC_BYTES;
    const { iv, macKey } = await getMediaKeys(mediaBytesOf(body.mediaKey), mediaType);
    const encLength = encryptedLengthOf(body);
    const checked = [];
    let prevOffset = 0;
    let alignedEnd = 0;
    const limit = Math.min(scanLengths.length, totalChunks, maxScans);
    for (let index = 0; index < limit; index += 1) {
        const isLast = index === scanLengths.length - 1;
        prevOffset += scanLengths[index];
        const segmentEnd = isLast
            ? encLength
            : alignedEnd + Math.ceil((prevOffset - alignedEnd) / 16) * 16;
        if (segmentEnd === undefined) {
            break;
        }
        const fetchStart = alignedEnd === 0 ? 0 : alignedEnd - 16;
        const fetched = await fetchMediaRange(url, fetchStart, segmentEnd - 1, fetchImpl);
        const window = alignedEnd === 0 ? Buffer.concat([iv, fetched]) : fetched;
        checked.push({ index, ok: entryMatches(macKey, window, declared, index), bytes: fetched.length });
        alignedEnd = segmentEnd;
    }
    return { kind: 'scans', totalChunks, checked, scanCount: scanLengths.length };
}

/**
 * Verify a media message's sidecar by fetching only the byte
 * ranges the checked entries cover, the way WA Web validates a
 * partial download before decrypting it. Streaming sidecars
 * check the first and last entries; scans sidecars check scan
 * entries in order up to `maxScans`. A mismatch is reported in
 * the result, not thrown, so callers can show it.
 *
 * @param {object} options
 * @param {object} options.body - Media message body.
 * @param {string} options.mediaType - Baileys media type (video, audio, image).
 * @param {Function} [options.fetchImpl] - Fetch override for tests.
 * @param {string} [options.host] - Media host override.
 * @param {number} [options.maxScans] - Scan entries to check at most.
 * @returns {Promise<object|null>} Report, or null when the message carries no sidecar.
 */
export async function verifySidecarRanges({
    body,
    mediaType,
    fetchImpl = fetch,
    host,
    maxScans = 32,
}) {
    const hasStreaming = Boolean(mediaBytesOf(body?.streamingSidecar)?.length);
    const hasScans = Boolean(mediaBytesOf(body?.scansSidecar)?.length)
        && Array.isArray(body?.scanLengths) && body.scanLengths.length > 0;
    if (!hasStreaming && !hasScans) {
        return null;
    }
    assertMediaProperties(body);
    if (!mediaBytesOf(body.mediaKey)) {
        throw new BotError('media-sidecar-no-key', 'Sidecar present but the message has no mediaKey');
    }
    const declared = mediaBytesOf(hasStreaming ? body.streamingSidecar : body.scansSidecar);
    if (declared.length % SIDECAR_MAC_BYTES !== 0) {
        throw new BotError(
            'media-sidecar-invalid',
            `Sidecar length ${declared.length} is not a multiple of ${SIDECAR_MAC_BYTES}`,
        );
    }
    if (!body.directPath) {
        throw new BotError('media-sidecar-no-path', 'Sidecar present but the message has no directPath');
    }
    const url = getUrlFromDirectPath(body.directPath, host);
    return hasStreaming
        ? verifyStreamingRanges({ body, mediaType, url, fetchImpl })
        : verifyScansRanges({ body, mediaType, url, fetchImpl, maxScans });
}

/**
 * Find the media body carrying a sidecar in a message payload.
 *
 * @param {object} message - WAMessage content.
 * @returns {{mediaType: string, body: object}|null} Media type and body.
 */
export function sidecarSourceOf(message) {
    const content = unwrapContent(message) ?? {};
    for (const [field, mediaType] of [
        ['videoMessage', 'video'],
        ['audioMessage', 'audio'],
        ['imageMessage', 'image'],
    ]) {
        const body = content[field];
        if (body && typeof body === 'object') {
            return { mediaType, body };
        }
    }
    return null;
}

/**
 * Find link favicon metadata in a message payload. WA Web
 * decrypts `extendedTextMessage.faviconMmsMetadata` as a
 * thumbnail-link media with its own mediaKey; the field is
 * absent from most link messages, so absence is a normal
 * result the caller reports honestly.
 *
 * @param {object} message - WAMessage content.
 * @returns {{metadata: object, matchedText?: string, canonicalUrl?: string}|null} Favicon source.
 */
export function faviconSourceOf(message) {
    const content = unwrapContent(message) ?? {};
    const extended = content.extendedTextMessage;
    if (!extended || typeof extended !== 'object') {
        return null;
    }
    const metadata = extended.faviconMmsMetadata;
    if (!metadata || typeof metadata !== 'object') {
        return null;
    }
    return {
        metadata,
        matchedText: extended.matchedText,
        canonicalUrl: extended.canonicalUrl,
    };
}

/**
 * Download and decrypt a link favicon through Baileys'
 * thumbnail-link media type, enforcing the declared plaintext
 * hash when the metadata carries one.
 *
 * @param {object} metadata - faviconMmsMetadata body.
 * @param {object} [options]
 * @param {Function} [options.downloadImpl] - downloadContentFromMessage override for tests.
 * @returns {Promise<Buffer>} Favicon image bytes.
 */
export async function downloadFavicon(metadata, { downloadImpl = downloadContentFromMessage } = {}) {
    const body = {
        mediaKey: metadata.mediaKey,
        directPath: metadata.directPath ?? metadata.thumbnailDirectPath,
        url: metadata.url,
        fileSha256: metadata.fileSha256 ?? metadata.thumbnailSha256,
        fileEncSha256: metadata.fileEncSha256 ?? metadata.thumbnailEncSha256,
    };
    assertMediaProperties(body);
    if (!mediaBytesOf(body.mediaKey)) {
        throw new BotError('favicon-no-key', 'faviconMmsMetadata carries no mediaKey');
    }
    if (!body.directPath && !body.url) {
        throw new BotError('favicon-no-path', 'faviconMmsMetadata carries no directPath or url');
    }
    let stream;
    try {
        stream = await downloadImpl(
            { mediaKey: body.mediaKey, directPath: body.directPath, url: body.url },
            'thumbnail-link',
            {},
        );
    } catch (error) {
        if (/MAC mismatch/i.test(error?.message ?? '')) {
            throw new BotError(
                'media-hmac-mismatch',
                'HMAC_MISMATCH: favicon ciphertext does not match its trailing MAC',
                { cause: error },
            );
        }
        throw error;
    }
    const chunks = [];
    for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk));
    }
    const bytes = Buffer.concat(chunks);
    if (!bytes.length) {
        throw new BotError('favicon-empty', 'Favicon download returned no bytes');
    }
    assertPlaintextHash(bytes, body.fileSha256);
    return bytes;
}
