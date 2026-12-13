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
    'Kirim .tovn bersama video, audio, atau voice note, atau reply media itu dengan .tovn. Maksimal 100 MB.';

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
 * WhatsApp voice-note waveform: 64 block averages of the decoded
 * audio, normalized so the loudest block is 100. Computed with
 * ffmpeg because Baileys only does it when the optional
 * audio-decode package is installed. Returns undefined when the
 * waveform cannot be computed; the voice note still sends.
 *
 * @param {string} opusPath - Converted Opus file path.
 * @param {string} rawPath - Scratch path for decoded samples.
 * @returns {Promise<Uint8Array|undefined>}
 */
async function computeWaveform(opusPath, rawPath) {
    try {
        await runTool('ffmpeg', [
            '-i', opusPath,
            '-vn',
            '-ac', '1',
            '-ar', '8000',
            '-f', 'f32le',
            '-y', rawPath,
        ]);
        const raw = await readFile(rawPath);
        const total = Math.floor(raw.length / 4);
        const samples = 64;
        const blockSize = Math.floor(total / samples);
        if (blockSize === 0) {
            return undefined;
        }
        const view = new DataView(raw.buffer, raw.byteOffset, total * 4);
        const averages = [];
        for (let i = 0; i < samples; i++) {
            let sum = 0;
            for (let j = 0; j < blockSize; j++) {
                sum += Math.abs(view.getFloat32((i * blockSize + j) * 4, true));
            }
            averages.push(sum / blockSize);
        }
        const max = Math.max(...averages);
        if (max === 0) {
            return new Uint8Array(samples);
        }
        return new Uint8Array(averages.map((value) => Math.floor(100 * value / max)));
    } catch {
        return undefined;
    }
}

/**
 * Convert media bytes to an Ogg Opus voice note with the system
 * ffmpeg, or return null when the media has no audio stream.
 *
 * @param {Buffer} input - Media bytes.
 * @returns {Promise<{audio: Buffer, waveform: Uint8Array|undefined}|null>}
 */
async function convertToVoiceNote(input) {
    const id = randomBytes(8).toString('hex');
    const inputPath = join(tmpdir(), `itsuki-tovn-${id}`);
    const outputPath = `${inputPath}.ogg`;
    const rawPath = `${inputPath}.f32`;
    await writeFile(inputPath, input);
    try {
        if (!(await hasAudioStream(inputPath))) {
            return null;
        }
        await runTool('ffmpeg', [
            '-i', inputPath,
            '-vn',
            '-c:a', 'libopus',
            '-b:a', '32k',
            '-ar', '48000',
            '-ac', '1',
            '-y', outputPath,
        ]);
        const audio = await readFile(outputPath);
        const waveform = await computeWaveform(outputPath, rawPath);
        return { audio, waveform };
    } finally {
        await unlink(inputPath).catch(() => {});
        await unlink(outputPath).catch(() => {});
        await unlink(rawPath).catch(() => {});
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
        throw new BotError('tovn-media-type', 'tovn requires buffered media');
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
    const converted = await convertToVoiceNote(media);
    if (converted === null) {
        await m.reply('Medianya tidak punya suara, jadi tidak bisa dijadikan voice note.');
        return;
    }
    await m.reply({
        audio: converted.audio,
        mimetype: 'audio/ogg; codecs=opus',
        ptt: true,
        waveform: converted.waveform,
    });
}

/**
 * Convert the command's own or quoted video, audio, or voice note
 * to a voice note and send it back.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 */
export default {
    name: 'tovn',
    aliases: ['vn'],
    description: 'Ubah video, audio, atau voice note jadi voice note.',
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
            await m.reply('Gagal mengonversi ke voice note. Coba media lain ya.');
        } finally {
            await setProcessing(m, false);
        }
    },
};
