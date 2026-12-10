import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BotError } from '../../lib/errors.js';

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
 * already in webp form is sent unchanged.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 */
export default {
    name: 'sticker',
    aliases: [],
    description: 'Ubah gambar/video menjadi stiker.',
    category: 'sticker',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    async run(m) {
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
        await m.reply({ sticker: webp });
    },
};
