/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { trySharpWebp } from './image.js';
import { buildStrictExif, injectExif } from './sticker-exif.js';

const FFMPEG_TIMEOUT_MS = 60_000;
const FFMPEG_MAX_BUFFER = 10 * 1024 * 1024;

function isWebp(buffer) {
    return buffer.length >= 12
        && buffer.toString('ascii', 0, 4) === 'RIFF'
        && buffer.toString('ascii', 8, 12) === 'WEBP';
}

function runFfmpeg(args) {
    return new Promise((resolve, reject) => {
        execFile('ffmpeg', args, { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: FFMPEG_MAX_BUFFER }, (error) => {
            if (error) {
                reject(error);
            } else {
                resolve();
            }
        });
    });
}

async function withTempFiles(input, outputExtension, convert) {
    const id = randomBytes(8).toString('hex');
    const inputPath = join(tmpdir(), `itsuki-sticker-${id}`);
    const outputPath = `${inputPath}.${outputExtension}`;
    await writeFile(inputPath, input);
    try {
        await convert(inputPath, outputPath);
        return await readFile(outputPath);
    } finally {
        await unlink(inputPath).catch(() => {});
        await unlink(outputPath).catch(() => {});
    }
}

/**
 * @param {Buffer} input - Image or video bytes.
 * @returns {Promise<Buffer>} WebP sticker bytes.
 */
export async function convertToWebp(input) {
    if (isWebp(input)) {
        return input;
    }
    const sharpWebp = await trySharpWebp(input);
    if (sharpWebp && sharpWebp.length <= 500 * 1024) {
        return sharpWebp;
    }
    const attempts = [
        { size: 512, fps: 24, quality: 45 },
        { size: 512, fps: 24, quality: 30 },
        { size: 512, fps: 20, quality: 25 },
        { size: 448, fps: 20, quality: 20 },
        { size: 384, fps: 15, quality: 20 },
        { size: 320, fps: 12, quality: 15 },
    ];
    let result;
    for (const attempt of attempts) {
        result = await withTempFiles(input, 'webp', (inputPath, outputPath) => runFfmpeg([
            '-i', inputPath,
            '-vf', `scale=${attempt.size}:${attempt.size}:force_original_aspect_ratio=decrease,fps=${attempt.fps}`,
            '-c:v', 'libwebp',
            '-quality', String(attempt.quality),
            '-loop', '0',
            '-an',
            '-y', outputPath,
        ]));
        if (result.length <= 500 * 1024) {
            break;
        }
    }
    return result;
}

/**
 * @param {Buffer} input - Audio or video bytes carrying a sound track.
 * @returns {Promise<Buffer>} Ogg Opus bytes, at most 30 seconds.
 */
export async function convertToStickerSound(input, maxSeconds = 30) {
    const mp3 = await withTempFiles(input, 'mp3', (inputPath, outputPath) => runFfmpeg([
        '-i', inputPath,
        '-t', String(maxSeconds),
        '-vn',
        '-c:a', 'libmp3lame',
        '-q:a', '4',
        '-y', outputPath,
    ]));
    return withTempFiles(mp3, 'ogg', (inputPath, outputPath) => runFfmpeg([
        '-i', inputPath,
        '-vn',
        '-c:a', 'libopus',
        '-ac', '1',
        '-ar', '48000',
        '-b:a', '64k',
        '-y', outputPath,
    ]));
}

/**
 * @param {string} text - Command text after the command name.
 * @param {object} [stickerConfig] - Sticker section of config.
 * @returns {{ packName: string, author: string }} Resolved names.
 */
export function resolveStickerNames(text, stickerConfig) {
    const configuredPack = typeof stickerConfig?.packName === 'string' && stickerConfig.packName.trim() !== ''
        ? stickerConfig.packName.trim()
        : 'Itsukichan';
    const configuredAuthor = typeof stickerConfig?.author === 'string' && stickerConfig.author.trim() !== ''
        ? stickerConfig.author.trim()
        : 'bot♡';
    const parts = (text ?? '').split('|').map((part) => part.trim());
    return {
        packName: parts[0] !== '' ? parts[0] : configuredPack,
        author: parts[1] !== undefined && parts[1] !== '' ? parts[1] : configuredAuthor,
    };
}

/**
 * @param {Buffer} webp - WebP sticker bytes.
 * @param {string} text - Command text after the command name.
 * @param {object} [stickerConfig] - Sticker section of config.
 * @returns {Buffer} Stamped sticker bytes, plain when stamping fails.
 */
export function stampSticker(webp, text, stickerConfig) {
    const { packName, author } = resolveStickerNames(text, stickerConfig);
    try {
        return injectExif(webp, buildStrictExif(packName, author));
    } catch {
        return webp;
    }
}
