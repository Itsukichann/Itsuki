/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

let sharpPromise;

/**
 * Load sharp when installed; resolve null when it is not, so callers
 * fall back to ffmpeg and the bot keeps running on small panels.
 *
 * @returns {Promise<Function|null>} The sharp factory or null.
 */
export function loadSharp() {
    sharpPromise ??= import('sharp')
        .then((module) => module.default ?? module)
        .catch(() => null);
    return sharpPromise;
}

async function ffmpegConvert(input, args) {
    const dir = await mkdtemp(join(tmpdir(), 'itsuki-image-'));
    try {
        const inputPath = join(dir, 'in');
        const outputPath = join(dir, 'out');
        await writeFile(inputPath, input);
        await promisify(execFile)('ffmpeg', ['-y', '-i', inputPath, ...args, outputPath]);
        return await readFile(outputPath);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

function jpegScaleFilter(maxEdge) {
    return `scale=w='min(${maxEdge},iw)':h='min(${maxEdge},ih)':force_original_aspect_ratio=decrease`;
}

function ffmpegJpegQuality(quality) {
    return String(Math.max(2, Math.round(31 - quality * 0.29)));
}

async function ffprobeDimensions(input) {
    const dir = await mkdtemp(join(tmpdir(), 'itsuki-image-'));
    try {
        const inputPath = join(dir, 'in');
        await writeFile(inputPath, input);
        const { stdout } = await promisify(execFile)('ffprobe', [
            '-v', 'error', '-select_streams', 'v:0',
            '-show_entries', 'stream=width,height', '-of', 'csv=p=0', inputPath,
        ]);
        const [width, height] = stdout.trim().split(',').map(Number);
        if (width > 0 && height > 0) {
            return { width, height };
        }
    } catch {
        // Unreadable input.
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
    return null;
}

/**
 * Square JPEG thumbnail, sharp when available, ffmpeg otherwise.
 *
 * @param {Buffer} input - Image bytes.
 * @param {number} size - Edge length in pixels.
 * @returns {Promise<Buffer>} JPEG bytes.
 */
export async function makeJpegThumbnail(input, size) {
    const sharp = await loadSharp();
    if (sharp) {
        try {
            return await sharp(input).resize(size, size).jpeg().toBuffer();
        } catch {
            // Fall through to ffmpeg.
        }
    }
    return ffmpegConvert(input, [
        '-vf', `scale=${size}:${size}:force_original_aspect_ratio=decrease,pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2`,
        '-frames:v', '1', '-f', 'image2',
    ]);
}

/**
 * Static image to 512px WebP, sharp when available. Returns null when
 * sharp is missing or the input is not a still image, so the caller
 * keeps its ffmpeg path for video and animation.
 *
 * @param {Buffer} input - Image bytes.
 * @returns {Promise<Buffer|null>} WebP bytes or null.
 */
export async function trySharpWebp(input) {
    const sharp = await loadSharp();
    if (!sharp) {
        return null;
    }
    try {
        const metadata = await sharp(input).metadata();
        if (!metadata.format || (metadata.pages ?? 1) > 1) {
            return null;
        }
        return await sharp(input)
            .resize(512, 512, { fit: 'inside' })
            .webp({ quality: 80 })
            .toBuffer();
    } catch {
        return null;
    }
}

/**
 * Pixel dimensions of an image, sharp when available, ffprobe
 * otherwise. Null when neither can read the input.
 *
 * @param {Buffer} input - Image bytes.
 * @returns {Promise<{width: number, height: number}|null>}
 */
export async function imageDimensions(input) {
    const sharp = await loadSharp();
    if (sharp) {
        try {
            const metadata = await sharp(input).metadata();
            if (metadata.width && metadata.height) {
                return { width: metadata.width, height: metadata.height };
            }
        } catch {
            // Fall through to ffprobe.
        }
    }
    return ffprobeDimensions(input);
}

/**
 * JPEG resized so the longest edge is at most maxEdge, never
 * upscaled, sharp when available, ffmpeg otherwise.
 *
 * @param {Buffer} input - Image bytes.
 * @param {number} maxEdge - Longest allowed edge in pixels.
 * @param {number} [quality] - JPEG quality 1-100.
 * @returns {Promise<Buffer>} JPEG bytes.
 */
export async function resizeJpegMaxEdge(input, maxEdge, quality = 82) {
    const sharp = await loadSharp();
    if (sharp) {
        try {
            return await sharp(input)
                .rotate()
                .resize(maxEdge, maxEdge, { fit: 'inside', withoutEnlargement: true })
                .jpeg({ quality })
                .toBuffer();
        } catch {
            // Fall through to ffmpeg.
        }
    }
    return ffmpegConvert(input, [
        '-vf', jpegScaleFilter(maxEdge),
        '-frames:v', '1', '-q:v', ffmpegJpegQuality(quality), '-f', 'image2',
    ]);
}

async function ffmpegJpegPair(input, sdEdge, hdEdge, sdQuality, hdQuality, hdNeeded) {
    if (!hdNeeded) {
        const sd = await ffmpegConvert(input, [
            '-vf', jpegScaleFilter(sdEdge),
            '-frames:v', '1', '-q:v', ffmpegJpegQuality(sdQuality), '-f', 'image2',
        ]);
        return { sd, hd: input };
    }
    const dir = await mkdtemp(join(tmpdir(), 'itsuki-image-'));
    try {
        const inputPath = join(dir, 'in');
        const sdPath = join(dir, 'out-sd');
        const hdPath = join(dir, 'out-hd');
        await writeFile(inputPath, input);
        await promisify(execFile)('ffmpeg', [
            '-y', '-i', inputPath,
            '-filter_complex',
            `[0:v]split=2[sdIn][hdIn];[sdIn]${jpegScaleFilter(sdEdge)}[sd];[hdIn]${jpegScaleFilter(hdEdge)}[hd]`,
            '-map', '[sd]', '-frames:v', '1', '-q:v', ffmpegJpegQuality(sdQuality), '-f', 'image2', sdPath,
            '-map', '[hd]', '-frames:v', '1', '-q:v', ffmpegJpegQuality(hdQuality), '-f', 'image2', hdPath,
        ]);
        const [sd, hd] = await Promise.all([readFile(sdPath), readFile(hdPath)]);
        return { sd, hd };
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

/**
 * SD and HD JPEGs from one decode: dimensions come from the same
 * sharp pipeline whose clones encode both sizes in parallel, and
 * the ffmpeg fallback splits one decoded frame into both outputs
 * in a single invocation. Null when the input is unreadable or
 * its longest edge does not exceed sdEdge, so no pair is needed.
 * With reuseOriginal, an input already within hdEdge is returned
 * untouched as the HD side instead of being re-encoded.
 *
 * @param {Buffer} input - Image bytes.
 * @param {object} options - Pair sizing.
 * @param {number} options.sdEdge - Longest SD edge in pixels.
 * @param {number} options.hdEdge - Longest HD edge in pixels.
 * @param {number} [options.sdQuality] - SD JPEG quality 1-100.
 * @param {number} [options.hdQuality] - HD JPEG quality 1-100.
 * @param {boolean} [options.reuseOriginal] - Keep input as HD when it fits.
 * @returns {Promise<{sd: Buffer, hd: Buffer}|null>}
 */
export async function makeJpegPair(input, { sdEdge, hdEdge, sdQuality = 80, hdQuality = 90, reuseOriginal = false }) {
    const sharp = await loadSharp();
    let base = null;
    let dimensions = null;
    if (sharp) {
        base = sharp(input);
        try {
            const metadata = await base.metadata();
            if (metadata.width && metadata.height) {
                dimensions = { width: metadata.width, height: metadata.height };
            }
        } catch {
            // Fall through to ffprobe.
        }
    }
    dimensions ??= await ffprobeDimensions(input);
    if (!dimensions) {
        return null;
    }
    const longest = Math.max(dimensions.width, dimensions.height);
    if (longest <= sdEdge) {
        return null;
    }
    const hdNeeded = !(reuseOriginal && longest <= hdEdge);
    if (base) {
        try {
            const encode = (edge, quality) => base.clone()
                .rotate()
                .resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
                .jpeg({ quality })
                .toBuffer();
            const [sd, hd] = await Promise.all([
                encode(sdEdge, sdQuality),
                hdNeeded ? encode(hdEdge, hdQuality) : Promise.resolve(input),
            ]);
            return { sd, hd };
        } catch {
            // Fall through to ffmpeg.
        }
    }
    return ffmpegJpegPair(input, sdEdge, hdEdge, sdQuality, hdQuality, hdNeeded);
}
