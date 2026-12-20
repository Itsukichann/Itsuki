/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Bounded in-memory ZIP extraction for sticker/Lottie
 * payloads (.was is a ZIP holding the Lottie JSON and
 * assets). Baileys 7.2.4 downloads the sticker bytes but
 * has no ZIP reader, and the bot carries no unzip
 * dependency, so this reads the central directory itself
 * on node:zlib inflateRawSync with a hard output cap.
 *
 * Bounds, all enforced before and during inflation:
 * archive size, entry count, per-entry and total
 * uncompressed size, compression ratio, stored/deflate
 * methods only, no ZIP64, no encryption, no data
 * descriptors with unknown sizes, and entry names that
 * are relative, traversal-free, and NUL-free. Nothing is
 * written to disk; callers get buffers and metadata.
 */

import { inflateRawSync } from 'node:zlib';

export const ZIP_LIMITS = {
    maxArchiveBytes: 10 * 1024 * 1024,
    maxEntries: 64,
    maxEntryBytes: 5 * 1024 * 1024,
    maxTotalBytes: 10 * 1024 * 1024,
    maxRatio: 100,
};

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

function findEndOfCentralDirectory(buffer) {
    const start = Math.max(0, buffer.length - 22 - 0xffff);
    for (let offset = buffer.length - 22; offset >= start; offset -= 1) {
        if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) {
            return offset;
        }
    }
    return -1;
}

function safeEntryName(name) {
    return typeof name === 'string'
        && name.length > 0
        && name.length <= 255
        && !name.includes('\0')
        && !name.includes('\\')
        && !name.startsWith('/')
        && !/^[a-zA-Z]:/.test(name)
        && !name.split('/').includes('..');
}

/**
 * Extract a ZIP archive in memory under hard bounds.
 *
 * @param {Buffer} input - Archive bytes.
 * @param {object} [limits] - Overrides merged over ZIP_LIMITS.
 * @returns {{entries: object[], totalBytes: number}} Entries with name, method, sizes, and data Buffer.
 */
export function extractBoundedZip(input, limits = {}) {
    const bounds = { ...ZIP_LIMITS, ...limits };
    const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input ?? []);
    if (!buffer.length || buffer.length > bounds.maxArchiveBytes) {
        throw new Error(`arsip ZIP ${buffer.length} byte di luar batas ${bounds.maxArchiveBytes}`);
    }
    const eocd = findEndOfCentralDirectory(buffer);
    if (eocd < 0) {
        throw new Error('bukan ZIP: end of central directory tidak ditemukan');
    }
    const entryCount = buffer.readUInt16LE(eocd + 10);
    const centralSize = buffer.readUInt32LE(eocd + 12);
    const centralOffset = buffer.readUInt32LE(eocd + 16);
    if (entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
        throw new Error('ZIP64 tidak didukung');
    }
    if (entryCount > bounds.maxEntries) {
        throw new Error(`entri ZIP ${entryCount} melebihi batas ${bounds.maxEntries}`);
    }
    if (centralOffset + centralSize > buffer.length) {
        throw new Error('central directory ZIP di luar arsip');
    }
    const entries = [];
    let totalBytes = 0;
    let offset = centralOffset;
    for (let index = 0; index < entryCount; index += 1) {
        if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== CENTRAL_SIGNATURE) {
            throw new Error(`central directory entri ${index} rusak`);
        }
        const flags = buffer.readUInt16LE(offset + 8);
        const method = buffer.readUInt16LE(offset + 10);
        const compressedSize = buffer.readUInt32LE(offset + 20);
        const uncompressedSize = buffer.readUInt32LE(offset + 24);
        const nameLength = buffer.readUInt16LE(offset + 28);
        const extraLength = buffer.readUInt16LE(offset + 30);
        const commentLength = buffer.readUInt16LE(offset + 32);
        const localOffset = buffer.readUInt32LE(offset + 42);
        const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
        offset += 46 + nameLength + extraLength + commentLength;
        if (!safeEntryName(name)) {
            throw new Error(`nama entri ZIP tidak aman: ${JSON.stringify(name.slice(0, 64))}`);
        }
        if (flags & 0x1) {
            throw new Error(`entri ZIP terenkripsi tidak didukung: ${name}`);
        }
        if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
            throw new Error('ZIP64 tidak didukung');
        }
        if (uncompressedSize > bounds.maxEntryBytes) {
            throw new Error(`entri ${name} ${uncompressedSize} byte melebihi batas ${bounds.maxEntryBytes}`);
        }
        totalBytes += uncompressedSize;
        if (totalBytes > bounds.maxTotalBytes) {
            throw new Error(`total ZIP melebihi batas ${bounds.maxTotalBytes} byte`);
        }
        if (compressedSize > 0 && uncompressedSize / compressedSize > bounds.maxRatio) {
            throw new Error(`rasio kompresi entri ${name} melebihi batas ${bounds.maxRatio}`);
        }
        if (name.endsWith('/')) {
            entries.push({ name, method, compressedSize, uncompressedSize, data: Buffer.alloc(0), directory: true });
            continue;
        }
        if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) {
            throw new Error(`local header entri ${name} rusak`);
        }
        const localNameLength = buffer.readUInt16LE(localOffset + 26);
        const localExtraLength = buffer.readUInt16LE(localOffset + 28);
        const dataStart = localOffset + 30 + localNameLength + localExtraLength;
        const dataEnd = dataStart + compressedSize;
        if (dataEnd > buffer.length) {
            throw new Error(`data entri ${name} di luar arsip`);
        }
        const compressed = buffer.subarray(dataStart, dataEnd);
        let data;
        if (method === 0) {
            data = Buffer.from(compressed);
        } else if (method === 8) {
            data = inflateRawSync(compressed, { maxOutputLength: bounds.maxEntryBytes });
        } else {
            throw new Error(`metode kompresi ZIP ${method} tidak didukung: ${name}`);
        }
        if (data.length !== uncompressedSize) {
            throw new Error(`ukuran entri ${name} tidak cocok: ${data.length} != ${uncompressedSize}`);
        }
        entries.push({ name, method, compressedSize, uncompressedSize, data, directory: false });
    }
    return { entries, totalBytes };
}

/**
 * Summarize the Lottie animation inside an extracted
 * .was archive without rendering it.
 *
 * @param {object[]} entries - Entries from extractBoundedZip.
 * @returns {object | undefined} Animation metadata, if a Lottie JSON is present.
 */
export function summarizeLottie(entries) {
    const jsonEntry = (entries ?? []).find((entry) => !entry.directory
        && /(^|\/)[^/]+\.json$/i.test(entry.name));
    if (!jsonEntry) {
        return undefined;
    }
    let parsed;
    try {
        parsed = JSON.parse(jsonEntry.data.toString('utf8'));
    } catch {
        return { entry: jsonEntry.name, validJson: false };
    }
    const frameRate = Number(parsed.fr) || undefined;
    const inPoint = Number(parsed.ip) || 0;
    const outPoint = Number(parsed.op) || undefined;
    return {
        entry: jsonEntry.name,
        validJson: true,
        version: typeof parsed.v === 'string' ? parsed.v : undefined,
        name: typeof parsed.nm === 'string' ? parsed.nm.slice(0, 80) : undefined,
        width: Number(parsed.w) || undefined,
        height: Number(parsed.h) || undefined,
        frameRate,
        durationSeconds: frameRate && outPoint !== undefined
            ? Math.round(((outPoint - inPoint) / frameRate) * 1000) / 1000
            : undefined,
        layers: Array.isArray(parsed.layers) ? parsed.layers.length : 0,
        assets: Array.isArray(parsed.assets) ? parsed.assets.length : 0,
    };
}
