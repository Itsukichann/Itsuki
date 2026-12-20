/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';

/**
 * Canonical WebP sticker hash without metadata, WA Web's
 * WAWebWebpCalculateWebpFilehashWithoutMetadata. Baileys
 * 7.2.4 has no EXIF parsing or hash-without-metadata. The
 * algorithm is truncation-based, not chunk-filtering: find
 * the first EXIF chunk (else the first XMP chunk), hash
 * everything before it with the RIFF size rewritten to the
 * truncated length. No VP8X flag fixup. With neither chunk
 * the hash is the raw file hash. WA Web stores it as
 * stickerHashWithoutMeta on favorite stickers, so the same
 * image stamped with different pack name or author collides
 * canonically while fileSha256 differs.
 */

function findChunk(buffer, fourCc) {
    let offset = 12;
    while (offset + 8 <= buffer.length) {
        const tag = buffer.toString('ascii', offset, offset + 4);
        const size = buffer.readUInt32LE(offset + 4);
        if (tag === fourCc) {
            return offset + 8 + size <= buffer.length ? offset : null;
        }
        offset += 8 + size + (size % 2);
    }
    return null;
}

/**
 * @param {Buffer} buffer - WebP bytes.
 * @returns {{hash: string, rawHash: string, cutChunk: string | null, hashedBytes: number}}
 * Canonical and raw SHA-256 hashes, base64 like WA Web.
 */
export function webpHashWithoutMetadata(buffer) {
    const bytes = Buffer.from(buffer);
    const rawHash = createHash('sha256').update(bytes).digest('base64');
    const exif = findChunk(bytes, 'EXIF');
    const cut = exif ?? findChunk(bytes, 'XMP ');
    if (cut === null || cut === undefined) {
        return { hash: rawHash, rawHash, cutChunk: null, hashedBytes: bytes.length };
    }
    const truncated = Buffer.from(bytes.subarray(0, cut));
    truncated.writeUInt32LE(truncated.length - 8, 4);
    return {
        hash: createHash('sha256').update(truncated).digest('base64'),
        rawHash,
        cutChunk: exif !== null && exif !== undefined ? 'EXIF' : 'XMP',
        hashedBytes: truncated.length,
    };
}
