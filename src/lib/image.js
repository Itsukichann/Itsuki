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
        '-vf', `scale=w='min(${maxEdge},iw)':h='min(${maxEdge},ih)':force_original_aspect_ratio=decrease`,
        '-frames:v', '1', '-q:v', String(Math.max(2, Math.round(31 - quality * 0.29))), '-f', 'image2',
    ]);
}
