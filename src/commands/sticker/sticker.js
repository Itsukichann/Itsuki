import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BotError } from '../../lib/errors.js';
import { buildStrictExif, injectExif } from '../../lib/sticker-exif.js';

const FFMPEG_TIMEOUT_MS = 60_000;
const FFMPEG_MAX_BUFFER = 10 * 1024 * 1024;
const MAX_VIDEO_SECONDS = 10;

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

async function convertToWebp(input) {
    if (isWebp(input)) {
        return input;
    }
    const id = randomBytes(8).toString('hex');
    const inputPath = join(tmpdir(), `itsuki-sticker-${id}`);
    const outputPath = `${inputPath}.webp`;
    await writeFile(inputPath, input);
    try {
        await runFfmpeg([
            '-i', inputPath,
            '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,fps=15',
            '-c:v', 'libwebp',
            '-loop', '0',
            '-an',
            '-y', outputPath,
        ]);
        return await readFile(outputPath);
    } finally {
        await unlink(inputPath).catch(() => {});
        await unlink(outputPath).catch(() => {});
    }
}

/**
 * Convert an image or video into a sticker. Baileys sends sticker
 * bytes as-is with an image/webp mimetype and performs no
 * conversion, so the command converts through the system ffmpeg
 * binary (the same binary Baileys itself uses for thumbnails)
 * and sends the result through the send adapter only. Media
 * already in webp form is sent unchanged. Videos longer than
 * 10 seconds are refused, judged from the message's own
 * duration field rather than by trimming.
 *
 * The converted WebP carries an EXIF watermark with the sticker
 * pack name and publisher. Names come from the command text
 * (`pack | author`), then the sticker section of config, then
 * the built-in defaults. When stamping fails the plain sticker
 * is sent.
 *
 * @param {string} text - Command text after `.sticker`.
 * @param {object} [stickerConfig] - Sticker section of config.
 * @returns {{ packName: string, author: string }} Resolved names.
 */
function resolveStickerNames(text, stickerConfig) {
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
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} [runtime] - Router runtime: command text and sticker config.
 */
export default {
    name: 'sticker',
    aliases: ['s'],
    description: 'Ubah gambar/video menjadi stiker.',
    category: 'sticker',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    async run(m, runtime) {
        const { text = '', sticker: stickerConfig } = runtime ?? {};
        if (typeof m.mediaSeconds === 'number' && m.mediaSeconds > MAX_VIDEO_SECONDS) {
            await m.reply('Kirim .sticker bersama gambar/video, atau reply gambar/video dengan .sticker. Video maks 10 detik.');
            return;
        }
        let media;
        try {
            media = await m.resolveMedia('buffer');
        } catch (error) {
            if (error instanceof BotError && error.code === 'no-media') {
                await m.reply('Kirim .sticker bersama gambar/video, atau reply gambar/video dengan .sticker.');
                return;
            }
            throw error;
        }
        if (!Buffer.isBuffer(media)) {
            throw new BotError('sticker-media-type', 'sticker conversion requires buffered media');
        }
        const webp = await convertToWebp(media);
        const { packName, author } = resolveStickerNames(text, stickerConfig);
        let stamped = webp;
        try {
            stamped = injectExif(webp, buildStrictExif(packName, author));
        } catch {
            stamped = webp;
        }
        await m.reply({ sticker: stamped });
    },
};
