import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BotError } from '../../lib/errors.js';

const FFMPEG_TIMEOUT_MS = 300_000;
const FFMPEG_MAX_BUFFER = 10 * 1024 * 1024;
const MAX_INPUT_BYTES = 100 * 1024 * 1024;
const INSTRUCTION =
    'Kirim .tomp3 bersama video, audio, atau voice note, atau reply media itu dengan .tomp3. Maksimal 100 MB.';

/**
 * Set or clear the processing reaction on the command message.
 * The reaction is cosmetic only; a failed react must never break
 * the conversion.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {boolean} on - True to show the clock, false to remove it.
 */
async function setProcessing(m, on) {
    try {
        await m.react(on ? '🕒' : '');
    } catch {
        // Reaction is cosmetic; ignore failures.
    }
}

function runTool(tool, args) {
    return new Promise((resolve, reject) => {
        execFile(tool, args, { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: FFMPEG_MAX_BUFFER }, (error, stdout) => {
            if (error) {
                reject(error);
            } else {
                resolve(stdout);
            }
        });
    });
}

/**
 * Whether the bytes already are MP3, by ID3 tag or frame sync.
 *
 * @param {Buffer} bytes - File bytes.
 * @returns {boolean}
 */
function isMp3(bytes) {
    if (bytes.length < 3) {
        return false;
    }
    if (bytes.toString('ascii', 0, 3) === 'ID3') {
        return true;
    }
    return bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
}

/**
 * Whether the file carries an audio stream, per ffprobe. A probe
 * failure answers true so conversion gets its chance and reports
 * its own error.
 *
 * @param {string} path - Input file path.
 * @returns {Promise<boolean>}
 */
async function hasAudioStream(path) {
    try {
        const stdout = await runTool('ffprobe', [
            '-v', 'error',
            '-select_streams', 'a',
            '-show_entries', 'stream=codec_type',
            '-of', 'csv=p=0',
            path,
        ]);
        return stdout.trim() !== '';
    } catch {
        return true;
    }
}

/**
 * Convert media bytes to MP3 with the system ffmpeg, or return
 * null when the media has no audio stream to convert.
 *
 * @param {Buffer} input - Media bytes.
 * @returns {Promise<Buffer|null>} MP3 bytes, or null without audio.
 */
async function convertToMp3(input) {
    const id = randomBytes(8).toString('hex');
    const inputPath = join(tmpdir(), `itsuki-tomp3-${id}`);
    const outputPath = `${inputPath}.mp3`;
    await writeFile(inputPath, input);
    try {
        if (!(await hasAudioStream(inputPath))) {
            return null;
        }
        await runTool('ffmpeg', [
            '-i', inputPath,
            '-vn',
            '-c:a', 'libmp3lame',
            '-q:a', '4',
            '-y', outputPath,
        ]);
        return await readFile(outputPath);
    } finally {
        await unlink(inputPath).catch(() => {});
        await unlink(outputPath).catch(() => {});
    }
}

async function runChecked(m) {
    let downloaded = null;
    try {
        downloaded = await m.downloadMedia('buffer');
    } catch (error) {
        if (error instanceof BotError && error.code === 'no-media') {
            downloaded = null;
        } else {
            throw error;
        }
    }
    if (downloaded === null) {
        await m.reply(INSTRUCTION);
        return;
    }
    const { type, media, mimetype } = downloaded;
    if (!Buffer.isBuffer(media)) {
        throw new BotError('tomp3-media-type', 'tomp3 requires buffered media');
    }
    const mime = mimetype || '';
    const convertible = type === 'video'
        || type === 'audio'
        || mime.startsWith('video/')
        || mime.startsWith('audio/');
    if (!convertible) {
        await m.reply(INSTRUCTION);
        return;
    }
    if (media.length > MAX_INPUT_BYTES) {
        await m.reply('Medianya lebih dari 100 MB, terlalu besar untuk dikonversi.');
        return;
    }
    // Baileys defaults an audio message without mimetype to opus,
    // which WhatsApp renders as a voice note; audio/mp4 keeps it
    // a regular audio file.
    if (mime === 'audio/mpeg' || isMp3(media)) {
        await m.reply({ audio: media, mimetype: 'audio/mp4' });
        return;
    }
    const audio = await convertToMp3(media);
    if (audio === null) {
        await m.reply('Medianya tidak punya suara, jadi tidak ada yang bisa dijadikan MP3.');
        return;
    }
    await m.reply({ audio, mimetype: 'audio/mp4' });
}

/**
 * Convert the command's own or quoted video, audio, or voice note
 * to MP3 and send it back as a regular audio file.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 */
export default {
    name: 'tomp3',
    aliases: ['mp3'],
    description: 'Ubah video, audio, atau voice note jadi MP3.',
    category: 'tools',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m) {
        await setProcessing(m, true);
        try {
            await runChecked(m);
        } catch {
            await m.reply('Gagal mengonversi ke MP3. Coba media lain ya.');
        } finally {
            await setProcessing(m, false);
        }
    },
};
