/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Progressive-JPEG first-scan decrypt. Baileys 7.2.4 can range
 * download (downloadContentFromMessage startByte/endByte) but
 * a range decrypt cannot check the trailing MAC and Baileys
 * knows nothing about scansSidecar, so the per-scan check is
 * built on Baileys' getMediaKeys and getUrlFromDirectPath,
 * reusing media-integrity's range fetch. The construction
 * mirrors the bot's upload patch and verifyScansRanges: scan
 * boundaries are plaintext offsets, each sidecar entry is the
 * first 10 bytes of HMAC-SHA256(macKey, prevBlock || cipher
 * segment) where prevBlock is the IV for scan 1 and the last
 * ciphertext block before the segment afterwards, and segment
 * ends are block-aligned except the last, whose window also
 * covers the trailing MAC. Every scan up to the requested one
 * is HMAC-validated before its plaintext is trusted; the
 * result is the JPEG prefix through that scan plus an EOI
 * marker so decoders render the partial progressive image.
 */

import { createDecipheriv, createHmac, timingSafeEqual } from 'node:crypto';
import { getMediaKeys, getUrlFromDirectPath } from '@whiskeysockets/baileys';
import { BotError } from './errors.js';
import {
    SIDECAR_MAC_BYTES,
    assertMediaProperties,
    fetchMediaRange,
    mediaBytesOf,
} from './media-integrity.js';

export const SCAN_MAX_FETCH_BYTES = 16 * 1024 * 1024;

function scanLengthsOf(body) {
    return (body?.scanLengths ?? []).map((value) => Number(value?.toNumber?.() ?? value));
}

function fileLengthOf(body) {
    const value = typeof body?.fileLength === 'number'
        ? body.fileLength
        : body?.fileLength?.toNumber?.();
    return Number.isFinite(value) ? value : undefined;
}

/**
 * Segment plan for a scansSidecar image: plaintext and aligned
 * ciphertext ranges per scan. The last scan ends two bytes
 * before fileLength (the EOI marker is not part of any scan),
 * and its HMAC window extends over padding and trailing MAC.
 *
 * @param {object} body - imageMessage body with scansSidecar/scanLengths.
 * @returns {object[]} Segments in scan order.
 * @throws {BotError} scan-invalid on a malformed declaration.
 */
export function progressiveScanPlan(body) {
    const declared = mediaBytesOf(body?.scansSidecar);
    const scanLengths = scanLengthsOf(body);
    if (!declared?.length || scanLengths.length === 0) {
        throw new BotError('scan-missing', 'Image carries no scansSidecar/scanLengths');
    }
    if (declared.length % SIDECAR_MAC_BYTES !== 0
        || declared.length / SIDECAR_MAC_BYTES !== scanLengths.length) {
        throw new BotError(
            'scan-invalid',
            `scansSidecar has ${declared.length / SIDECAR_MAC_BYTES} entries for ${scanLengths.length} scanLengths`,
        );
    }
    if (scanLengths.some((length) => !Number.isInteger(length) || length <= 0)) {
        throw new BotError('scan-invalid', 'scanLengths must be positive integers');
    }
    const fileLength = fileLengthOf(body);
    const plainTotal = scanLengths.reduce((sum, length) => sum + length, 0);
    if (fileLength !== undefined && fileLength - plainTotal !== 2) {
        throw new BotError(
            'scan-invalid',
            `scanLengths sum ${plainTotal} does not end at fileLength ${fileLength} minus EOI`,
        );
    }
    const paddedLength = fileLength === undefined
        ? undefined
        : fileLength + (16 - (fileLength % 16));
    const segments = [];
    let plainStart = 0;
    let alignedStart = 0;
    for (let index = 0; index < scanLengths.length; index += 1) {
        const plainEnd = plainStart + scanLengths[index];
        const isLast = index === scanLengths.length - 1;
        const alignedEnd = isLast && paddedLength !== undefined
            ? paddedLength
            : alignedStart + Math.ceil((plainEnd - alignedStart) / 16) * 16;
        segments.push({
            index,
            scanLength: scanLengths[index],
            plainStart,
            plainEnd,
            alignedStart,
            alignedEnd,
            hmacEnd: isLast && paddedLength !== undefined
                ? paddedLength + SIDECAR_MAC_BYTES
                : alignedEnd,
            isLast,
        });
        plainStart = plainEnd;
        alignedStart = alignedEnd;
    }
    return segments;
}

function assertProgressiveJpeg(prefix) {
    if (prefix.length < 4 || prefix[0] !== 0xff || prefix[1] !== 0xd8) {
        throw new BotError('scan-not-jpeg', 'Decrypted scan does not start with JPEG SOI');
    }
    let offset = 2;
    while (offset + 4 <= prefix.length) {
        if (prefix[offset] !== 0xff) {
            break;
        }
        const marker = prefix[offset + 1];
        if (marker === 0xc2) {
            return;
        }
        if (marker === 0xda || marker === 0xd9) {
            break;
        }
        const segmentLength = prefix.readUInt16BE(offset + 2);
        if (segmentLength < 2) {
            break;
        }
        offset += 2 + segmentLength;
    }
    throw new BotError('scan-not-progressive', 'Decrypted scan carries no progressive SOF2 marker before SOS');
}

/**
 * Download, HMAC-validate, and decrypt scans 1..throughScan+1
 * of a progressive JPEG, fetching only those segments.
 *
 * @param {object} body - imageMessage body.
 * @param {object} [options]
 * @param {number} [options.throughScan] - Last scan index to include, 0-based.
 * @param {Function} [options.fetchImpl] - Fetch override for tests.
 * @param {string} [options.host] - Media host override.
 * @param {number} [options.maxFetchBytes] - Ciphertext budget.
 * @returns {Promise<object>} JPEG bytes (EOI appended), scan counts, fetched bytes.
 * @throws {BotError} On malformed declaration or any per-scan HMAC mismatch.
 */
export async function decryptProgressiveScans(body, {
    throughScan = 0,
    fetchImpl = fetch,
    host,
    maxFetchBytes = SCAN_MAX_FETCH_BYTES,
} = {}) {
    assertMediaProperties(body);
    const segments = progressiveScanPlan(body);
    if (!Number.isInteger(throughScan) || throughScan < 0 || throughScan >= segments.length) {
        throw new BotError(
            'scan-invalid',
            `throughScan ${throughScan} outside 0..${segments.length - 1}`,
        );
    }
    if (!mediaBytesOf(body.mediaKey)) {
        throw new BotError('scan-no-key', 'scansSidecar present but the message has no mediaKey');
    }
    if (!body.directPath) {
        throw new BotError('scan-no-path', 'scansSidecar present but the message has no directPath');
    }
    const wanted = segments.slice(0, throughScan + 1);
    if (wanted[wanted.length - 1].isLast && fileLengthOf(body) === undefined) {
        throw new BotError('scan-invalid', 'Last scan HMAC window needs the declared fileLength');
    }
    const fetchBytes = wanted.reduce(
        (sum, segment) => sum + (segment.hmacEnd - segment.alignedStart) + 16,
        0,
    );
    if (fetchBytes > maxFetchBytes) {
        throw new BotError(
            'scan-too-large',
            `Scans through ${throughScan} need ${fetchBytes} ciphertext bytes, budget ${maxFetchBytes}`,
        );
    }
    const declared = mediaBytesOf(body.scansSidecar);
    const { iv, cipherKey, macKey } = await getMediaKeys(mediaBytesOf(body.mediaKey), 'image');
    const url = getUrlFromDirectPath(body.directPath, host);
    const prefix = Buffer.alloc(wanted[wanted.length - 1].plainEnd);
    let fetchedBytes = 0;
    for (const segment of wanted) {
        const fetchStart = segment.alignedStart === 0 ? 0 : segment.alignedStart - 16;
        const fetched = await fetchMediaRange(url, fetchStart, segment.hmacEnd - 1, fetchImpl);
        fetchedBytes += fetched.length;
        const window = segment.alignedStart === 0
            ? Buffer.concat([iv, fetched])
            : fetched;
        const expectedWindow = 16 + (segment.hmacEnd - segment.alignedStart);
        if (window.length !== expectedWindow) {
            throw new BotError(
                'scan-short-range',
                `Scan ${segment.index + 1} range returned ${fetched.length} bytes, expected ${expectedWindow - 16}`,
            );
        }
        const computed = createHmac('sha256', macKey)
            .update(window)
            .digest()
            .subarray(0, SIDECAR_MAC_BYTES);
        const expected = declared.subarray(
            segment.index * SIDECAR_MAC_BYTES,
            (segment.index + 1) * SIDECAR_MAC_BYTES,
        );
        if (!timingSafeEqual(computed, expected)) {
            throw new BotError(
                'scan-hmac-mismatch',
                `SCAN_HMAC_MISMATCH: scan ${segment.index + 1} ciphertext does not match its scansSidecar entry`,
            );
        }
        const prevBlock = window.subarray(0, 16);
        const cipher = window.subarray(16, 16 + (segment.alignedEnd - segment.alignedStart));
        const decipher = createDecipheriv('aes-256-cbc', cipherKey, prevBlock);
        decipher.setAutoPadding(false);
        const plain = Buffer.concat([decipher.update(cipher), decipher.final()]);
        const copyEnd = Math.min(segment.alignedEnd, prefix.length);
        plain.copy(prefix, segment.alignedStart, 0, copyEnd - segment.alignedStart);
    }
    assertProgressiveJpeg(prefix);
    const hasEoi = prefix.length >= 2
        && prefix[prefix.length - 2] === 0xff
        && prefix[prefix.length - 1] === 0xd9;
    return {
        bytes: hasEoi ? prefix : Buffer.concat([prefix, Buffer.from([0xff, 0xd9])]),
        prefixBytes: prefix.length,
        appendedEoi: !hasEoi,
        scansChecked: wanted.length,
        totalScans: segments.length,
        fetchedBytes,
        scanLengths: segments.map((segment) => segment.scanLength),
    };
}
