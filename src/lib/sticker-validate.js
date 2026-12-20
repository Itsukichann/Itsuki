/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Received-sticker validation against decompression bombs.
 * Baileys 7.2.4 downloads and decrypts sticker bytes without
 * inspecting the WebP container, so a small file can declare a
 * huge canvas or thousands of animation frames and only blow
 * up when a decoder (ffmpeg/sharp in the sticker commands)
 * expands it. This parses only RIFF chunk headers, canvas and
 * frame dimensions, never pixel data, and budgets the decoded
 * RGBA size before anything decodes the sticker. It also
 * checks the sound link: WA Web attaches a sticker sound only
 * when the WebP EXIF metadata carries `sound-sha256` matching
 * the audioMessage fileSha256 (WAWebAttachStickerPackSounds,
 * the same link send-sticker-pack writes).
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import { BotError } from './errors.js';
import { mediaBytesOf } from './media-integrity.js';

export const STICKER_MAX_BYTES = 1024 * 1024;
export const STICKER_MAX_DIMENSION = 1024;
export const STICKER_MAX_FRAMES = 2000;
export const STICKER_MAX_DECODED_BYTES = 256 * 1024 * 1024;

const VP8X_ANIMATION_FLAG = 0x02;

function read24(buffer, offset) {
    return buffer[offset] | (buffer[offset + 1] << 8) | (buffer[offset + 2] << 16);
}

function chunkList(buffer, start, end, problems, label) {
    const chunks = [];
    let offset = start;
    while (offset < end) {
        if (offset + 8 > end) {
            problems.push(`${label} chunk header truncated at ${offset}`);
            return chunks;
        }
        const fourCc = buffer.toString('ascii', offset, offset + 4);
        const size = buffer.readUInt32LE(offset + 4);
        const payloadStart = offset + 8;
        const payloadEnd = payloadStart + size;
        if (payloadEnd > end) {
            problems.push(`${label} chunk ${fourCc} size ${size} overruns container at ${offset}`);
            return chunks;
        }
        if (size % 2 === 1 && payloadEnd === end) {
            problems.push(`${label} chunk ${fourCc} missing RIFF pad byte`);
            return chunks;
        }
        chunks.push({ fourCc, start: payloadStart, end: payloadEnd, size });
        offset = payloadEnd + (size % 2);
    }
    return chunks;
}

function vp8Dimensions(buffer, chunk) {
    if (chunk.size < 10 || (buffer[chunk.start] & 0x01) !== 0) {
        return undefined;
    }
    if (buffer[chunk.start + 3] !== 0x9d
        || buffer[chunk.start + 4] !== 0x01
        || buffer[chunk.start + 5] !== 0x2a) {
        return undefined;
    }
    return {
        width: buffer.readUInt16LE(chunk.start + 6) & 0x3fff,
        height: buffer.readUInt16LE(chunk.start + 8) & 0x3fff,
    };
}

function vp8lDimensions(buffer, chunk) {
    if (chunk.size < 5 || buffer[chunk.start] !== 0x2f) {
        return undefined;
    }
    const bits = buffer.readUInt32LE(chunk.start + 1);
    return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >> 14) & 0x3fff) + 1,
    };
}

function exifSoundHash(buffer, chunks) {
    const exif = chunks.find((chunk) => chunk.fourCc === 'EXIF');
    if (!exif) {
        return undefined;
    }
    const text = buffer.toString('utf8', exif.start, exif.end);
    const jsonStart = text.indexOf('{');
    if (jsonStart === -1) {
        return undefined;
    }
    try {
        const parsed = JSON.parse(text.slice(jsonStart).replace(/\0+$/, ''));
        return typeof parsed['sound-sha256'] === 'string'
            ? parsed['sound-sha256']
            : undefined;
    } catch {
        return undefined;
    }
}

function declaredNumber(value) {
    const number = typeof value === 'number' ? value : value?.toNumber?.();
    return Number.isFinite(number) ? number : undefined;
}

/**
 * Problems visible from the message declaration alone, before
 * any download: an over-limit fileLength or canvas never needs
 * fetching. Lottie stickers are not WebP and are exempt.
 *
 * @param {object} body - stickerMessage body.
 * @returns {string[]} Hard problems; empty when within limits.
 */
export function stickerDeclaredProblems(body) {
    if (!body || body.isLottie || body.mimetype === 'application/was') {
        return [];
    }
    const problems = [];
    const fileLength = declaredNumber(body.fileLength);
    if (fileLength !== undefined && fileLength > STICKER_MAX_BYTES) {
        problems.push(`declared fileLength ${fileLength} exceeds ${STICKER_MAX_BYTES} bytes`);
    }
    for (const field of ['width', 'height']) {
        const value = declaredNumber(body[field]);
        if (value !== undefined && value > STICKER_MAX_DIMENSION) {
            problems.push(`declared ${field} ${value} exceeds ${STICKER_MAX_DIMENSION}px`);
        }
    }
    return problems;
}

/**
 * Validate received sticker WebP bytes without decoding them.
 * Hard `problems` are malformed RIFF structure or a clear
 * limit breach; `warnings` are declaration mismatches and a
 * broken sound link, which the download path reports but does
 * not reject on.
 *
 * @param {Buffer} bytes - Downloaded sticker bytes.
 * @param {object} [options]
 * @param {object} [options.body] - stickerMessage body, for declared fields and the sound link.
 * @param {Buffer} [options.soundBytes] - Downloaded sound, hashed against the link when given.
 * @returns {object} Report with dimensions, frame count, decoded budget, problems, warnings.
 */
export function validateReceivedSticker(bytes, { body, soundBytes } = {}) {
    const problems = [];
    const warnings = [];
    const report = {
        ok: false,
        bytes: bytes?.length ?? 0,
        width: undefined,
        height: undefined,
        animated: false,
        frames: 0,
        decodedBytes: 0,
        sound: { linked: false, exifHash: undefined, declaredHash: undefined },
        problems,
        warnings,
    };
    if (body?.isLottie || body?.mimetype === 'application/was') {
        report.ok = true;
        warnings.push('stiker Lottie bukan WebP, validasi WebP dilewati');
        return report;
    }
    if (!Buffer.isBuffer(bytes) || bytes.length < 12) {
        problems.push('sticker is not a WebP buffer');
        return report;
    }
    if (bytes.length > STICKER_MAX_BYTES) {
        problems.push(`sticker ${bytes.length} bytes exceeds ${STICKER_MAX_BYTES} bytes`);
    }
    if (bytes.toString('ascii', 0, 4) !== 'RIFF'
        || bytes.toString('ascii', 8, 12) !== 'WEBP') {
        problems.push('missing RIFF/WEBP signature');
        return report;
    }
    const riffSize = bytes.readUInt32LE(4);
    if (riffSize !== bytes.length - 8) {
        problems.push(`RIFF size ${riffSize} does not match file length ${bytes.length}`);
    }
    const chunks = chunkList(bytes, 12, bytes.length, problems, 'RIFF');
    const vp8x = chunks.find((chunk) => chunk.fourCc === 'VP8X');
    const anim = chunks.find((chunk) => chunk.fourCc === 'ANIM');
    const anmf = chunks.filter((chunk) => chunk.fourCc === 'ANMF');
    const imageChunk = chunks.find((chunk) => chunk.fourCc === 'VP8 ' || chunk.fourCc === 'VP8L');
    if (vp8x && vp8x.size >= 10) {
        report.width = read24(bytes, vp8x.start + 4) + 1;
        report.height = read24(bytes, vp8x.start + 7) + 1;
        report.animated = (bytes[vp8x.start] & VP8X_ANIMATION_FLAG) !== 0;
    } else if (imageChunk) {
        const dimensions = imageChunk.fourCc === 'VP8 '
            ? vp8Dimensions(bytes, imageChunk)
            : vp8lDimensions(bytes, imageChunk);
        report.width = dimensions?.width;
        report.height = dimensions?.height;
    }
    if (anim) {
        report.animated = true;
    }
    if (!imageChunk && anmf.length === 0) {
        problems.push('no VP8/VP8L image chunk or ANMF frame');
    }
    if (!report.width || !report.height) {
        problems.push('canvas dimensions unreadable');
    } else if (report.width > STICKER_MAX_DIMENSION
        || report.height > STICKER_MAX_DIMENSION) {
        problems.push(`canvas ${report.width}x${report.height} exceeds ${STICKER_MAX_DIMENSION}px`);
    }
    report.frames = anmf.length > 0 ? anmf.length : (imageChunk ? 1 : 0);
    if (anmf.length > STICKER_MAX_FRAMES) {
        problems.push(`${anmf.length} ANMF frames exceeds ${STICKER_MAX_FRAMES}`);
    }
    if (report.animated && anmf.length === 0) {
        warnings.push('marked animated but carries no ANMF frame');
    }
    let decoded = 0;
    for (const frame of anmf) {
        if (frame.size < 16) {
            problems.push('ANMF frame header truncated');
            continue;
        }
        const frameWidth = read24(bytes, frame.start + 6) + 1;
        const frameHeight = read24(bytes, frame.start + 9) + 1;
        if (frameWidth > STICKER_MAX_DIMENSION || frameHeight > STICKER_MAX_DIMENSION) {
            problems.push(`frame ${frameWidth}x${frameHeight} exceeds ${STICKER_MAX_DIMENSION}px`);
        }
        decoded += frameWidth * frameHeight * 4;
        if (decoded > STICKER_MAX_DECODED_BYTES) {
            problems.push(`decoded frame budget exceeds ${STICKER_MAX_DECODED_BYTES} bytes`);
            break;
        }
        const subChunks = chunkList(bytes, frame.start + 16, frame.end, problems, 'ANMF');
        if (!subChunks.some((chunk) => chunk.fourCc === 'VP8 ' || chunk.fourCc === 'VP8L')) {
            problems.push('ANMF frame carries no VP8/VP8L image chunk');
        }
    }
    if (anmf.length === 0 && report.width && report.height) {
        decoded = report.width * report.height * 4;
        if (decoded > STICKER_MAX_DECODED_BYTES) {
            problems.push(`decoded canvas budget exceeds ${STICKER_MAX_DECODED_BYTES} bytes`);
        }
    }
    report.decodedBytes = decoded;
    if (body) {
        problems.push(...stickerDeclaredProblems(body));
        const declaredLength = declaredNumber(body.fileLength);
        if (declaredLength !== undefined && declaredLength !== bytes.length) {
            warnings.push(`declared fileLength ${declaredLength} != downloaded ${bytes.length}`);
        }
        for (const field of ['width', 'height']) {
            const declared = declaredNumber(body[field]);
            if (declared && report[field] && declared !== report[field]) {
                warnings.push(`declared ${field} ${declared} != WebP canvas ${report[field]}`);
            }
        }
        if (body.isAnimated !== undefined && Boolean(body.isAnimated) !== (anmf.length > 0)) {
            warnings.push(`declared isAnimated ${Boolean(body.isAnimated)} != ANMF frames ${anmf.length}`);
        }
        const audio = body.audioMessage;
        const declaredHash = mediaBytesOf(audio?.fileSha256);
        report.sound.declaredHash = declaredHash?.toString('base64');
        report.sound.exifHash = exifSoundHash(bytes, chunks);
        if (audio) {
            if (!declaredHash || declaredHash.length !== 32) {
                warnings.push('sticker audioMessage carries no 32-byte fileSha256');
            } else if (!report.sound.exifHash) {
                warnings.push('sticker has sound but WebP EXIF carries no sound-sha256 link');
            } else if (report.sound.exifHash !== report.sound.declaredHash) {
                warnings.push('EXIF sound-sha256 does not match audioMessage fileSha256');
            } else {
                report.sound.linked = true;
            }
        } else if (report.sound.exifHash) {
            warnings.push('WebP EXIF carries sound-sha256 but the message has no audioMessage');
        }
        if (soundBytes && declaredHash?.length === 32) {
            const actual = createHash('sha256').update(soundBytes).digest();
            if (!timingSafeEqual(actual, declaredHash)) {
                warnings.push('downloaded sound does not hash to audioMessage fileSha256');
                report.sound.linked = false;
            }
        }
    }
    report.ok = problems.length === 0;
    return report;
}

/**
 * @param {Buffer} bytes - Downloaded sticker bytes.
 * @param {object} [options] - Passed to validateReceivedSticker; `strict` also rejects warnings.
 * @returns {object} Validation report.
 * @throws {BotError} sticker-invalid on a hard problem (or warning when strict).
 */
export function assertReceivedSticker(bytes, options = {}) {
    const report = validateReceivedSticker(bytes, options);
    const failures = options.strict
        ? [...report.problems, ...report.warnings]
        : report.problems;
    if (failures.length > 0) {
        throw new BotError('sticker-invalid', `Sticker rejected: ${failures.join('; ')}`);
    }
    return report;
}
