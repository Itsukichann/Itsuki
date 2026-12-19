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
import { resizeJpegMaxEdge } from './image.js';

export const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
export const MAX_MEDIA_CAPTION = 1000;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const FFMPEG_MAX_BUFFER = 10 * 1024 * 1024;
const PARALLEL_MIN_BYTES = 1024 * 1024;
const PARALLEL_CHUNK_BYTES = 4 * 1024 * 1024;
const PARALLEL_CONNECTIONS = 8;
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 180_000;
const DEFAULT_MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;

/**
 * Set or clear the processing reaction on the command message.
 * The reaction is cosmetic only; a failed react must never break
 * the command.
 *
 * @param {import('../core/context.js').MessageContext} m - Message context.
 * @param {boolean} on - True to show the clock, false to remove it.
 */
export async function setProcessing(m, on) {
    try {
        await m.react(on ? '🕒' : '');
    } catch {
        // Reaction is cosmetic; ignore failures.
    }
}

/**
 * Run a system tool and return its stdout.
 *
 * @param {string} tool - Executable name.
 * @param {string[]} args - Arguments.
 * @param {{timeoutMs?: number}} [options]
 * @returns {Promise<string>} Stdout.
 */
export function runTool(tool, args, { timeoutMs = 300_000 } = {}) {
    return new Promise((resolve, reject) => {
        execFile(tool, args, { timeout: timeoutMs, maxBuffer: FFMPEG_MAX_BUFFER }, (error, stdout) => {
            if (error) {
                reject(error);
            } else {
                resolve(stdout);
            }
        });
    });
}

/**
 * Run ffmpeg; resolves on success, rejects on failure.
 *
 * @param {string[]} args - Arguments.
 * @param {{timeoutMs?: number}} [options]
 * @returns {Promise<void>}
 */
export function runFfmpeg(args, { timeoutMs = 60_000 } = {}) {
    return new Promise((resolve, reject) => {
        execFile('ffmpeg', args, { timeout: timeoutMs, maxBuffer: FFMPEG_MAX_BUFFER }, (error) => {
            if (error) {
                reject(error);
            } else {
                resolve();
            }
        });
    });
}

/**
 * First URL matching the pattern in the text, with trailing
 * punctuation stripped, or null.
 *
 * @param {string} text - Text to search.
 * @param {RegExp} pattern - URL pattern for the service.
 * @returns {string|null}
 */
export function findUrl(text, pattern) {
    const match = (text ?? '').match(pattern);
    if (!match) {
        return null;
    }
    return match[0].replace(/[.,);!?]+$/, '');
}

function tooLargeError() {
    const error = new Error('media terlalu besar untuk diunduh');
    error.code = 'media-too-large';
    return error;
}

async function readBodyCapped(res, maxBytes) {
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) {
        await res.body?.cancel().catch(() => {});
        throw tooLargeError();
    }
    if (!res.body) {
        return Buffer.alloc(0);
    }
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) {
            break;
        }
        total += value.length;
        if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw tooLargeError();
        }
        chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, total);
}

async function fetchBytesParallel(url, size, userAgent, timeoutMs, signal = null) {
    const ranges = [];
    for (let start = 0; start < size; start += PARALLEL_CHUNK_BYTES) {
        ranges.push([start, Math.min(size - 1, start + PARALLEL_CHUNK_BYTES - 1)]);
    }
    const chunks = new Array(ranges.length);
    const controller = new AbortController();
    let next = 0;
    async function worker() {
        while (next < ranges.length && !controller.signal.aborted) {
            const index = next++;
            const [start, end] = ranges[index];
            const expected = end - start + 1;
            let lastError;
            for (let attempt = 0; attempt < 3; attempt++) {
                try {
                    const res = await fetch(url, {
                        headers: { 'User-Agent': userAgent, Range: `bytes=${start}-${end}` },
                        signal: AbortSignal.any([
                            AbortSignal.timeout(timeoutMs),
                            controller.signal,
                            ...(signal ? [signal] : []),
                        ]),
                    });
                    if (res.status !== 206) {
                        await res.body?.cancel().catch(() => {});
                        throw new Error(`media tidak bisa diunduh (status ${res.status})`);
                    }
                    const chunk = await readBodyCapped(res, expected);
                    if (chunk.length !== expected) {
                        throw new Error('media tidak bisa diunduh (ukuran tidak cocok)');
                    }
                    chunks[index] = chunk;
                    lastError = null;
                    break;
                } catch (error) {
                    lastError = error;
                    if (controller.signal.aborted || signal?.aborted || error?.code === 'media-too-large') {
                        break;
                    }
                    if (attempt < 2) {
                        await new Promise((resolve) => setTimeout(resolve, 1200 * (attempt + 1)));
                    }
                }
            }
            if (lastError) {
                controller.abort();
                throw lastError;
            }
        }
    }
    await Promise.all(
        Array.from({ length: Math.min(PARALLEL_CONNECTIONS, ranges.length) }, () => worker()),
    );
    const bytes = Buffer.concat(chunks);
    if (bytes.length !== size) {
        throw new Error('media tidak bisa diunduh (ukuran tidak cocok)');
    }
    return bytes;
}

/**
 * Download a URL's bytes with retries. When the size is known and
 * over 1 MiB, ranged chunks download in parallel first (some CDNs
 * throttle a single full-file connection), falling back to the
 * plain download when ranges fail.
 *
 * @param {string} url - Media URL.
 * @param {{userAgent?: string, size?: number|null, timeoutMs?: number, maxBytes?: number, signal?: AbortSignal}} [options]
 * @returns {Promise<Buffer>}
 */
export async function fetchBytes(url, {
    userAgent = USER_AGENT,
    headers = {},
    size = null,
    timeoutMs = DEFAULT_DOWNLOAD_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_DOWNLOAD_BYTES,
    signal = null,
} = {}) {
    if (typeof size === 'number' && size > maxBytes) {
        throw tooLargeError();
    }
    if (typeof size === 'number' && size > PARALLEL_MIN_BYTES) {
        try {
            return await fetchBytesParallel(url, size, userAgent, timeoutMs, signal);
        } catch (error) {
            if (signal?.aborted) {
                throw error;
            }
            // Fall through to the single download below.
        }
    }
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const res = await fetch(url, {
                headers: { 'User-Agent': userAgent, ...headers },
                signal: signal
                    ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal])
                    : AbortSignal.timeout(timeoutMs),
            });
            if (!res.ok) {
                await res.body?.cancel().catch(() => {});
                throw new Error(`media tidak bisa diunduh (status ${res.status})`);
            }
            return await readBodyCapped(res, maxBytes);
        } catch (error) {
            lastError = error;
            if (error?.code === 'media-too-large' || signal?.aborted) {
                break;
            }
            if (attempt < 2) {
                await new Promise((resolve) => setTimeout(resolve, 1200 * (attempt + 1)));
            }
        }
    }
    throw lastError;
}

/**
 * Download many photos with bounded concurrency, keeping input
 * order. A failed download is dropped instead of failing the
 * rest; the caller supplies the per-photo download so
 * host-specific headers, validation, and version fallback stay
 * with the command.
 *
 * @template T
 * @param {T[]} items - Photos to download, in send order.
 * @param {(item: T) => Promise<Buffer>} download - Per-photo download.
 * @param {{concurrency?: number}} [options]
 * @returns {Promise<Buffer[]>} Successful downloads, in input order.
 */
export async function fetchBytesMany(items, download, { concurrency = 4 } = {}) {
    const results = new Array(items.length).fill(null);
    let next = 0;
    async function worker() {
        while (next < items.length) {
            const index = next++;
            try {
                results[index] = await download(items[index]);
            } catch {
                // One failed photo must not stop the rest.
            }
        }
    }
    const workers = Math.max(1, Math.min(concurrency, items.length));
    await Promise.all(Array.from({ length: workers }, () => worker()));
    return results.filter((bytes) => bytes !== null);
}

/**
 * Whether the file carries an audio stream, per ffprobe. A probe
 * failure answers true so conversion gets its chance and reports
 * its own error.
 *
 * @param {string} path - Input file path.
 * @returns {Promise<boolean>}
 */
export async function hasAudioStream(path) {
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
 * Convert media bytes to MP3 with the system ffmpeg. With
 * checkAudio, media without an audio stream returns null instead
 * of failing the conversion.
 *
 * @param {Buffer} input - Media bytes.
 * @param {{checkAudio?: boolean, timeoutMs?: number}} [options]
 * @returns {Promise<Buffer|null>} MP3 bytes, or null without audio.
 */
export async function convertToMp3(input, { checkAudio = false, timeoutMs = 60_000 } = {}) {
    const id = randomBytes(8).toString('hex');
    const inputPath = join(tmpdir(), `itsuki-mp3-${id}`);
    const outputPath = `${inputPath}.mp3`;
    await writeFile(inputPath, input);
    try {
        if (checkAudio && !(await hasAudioStream(inputPath))) {
            return null;
        }
        await runFfmpeg([
            '-i', inputPath,
            '-vn',
            '-c:a', 'libmp3lame',
            '-q:a', '4',
            '-y', outputPath,
        ], { timeoutMs });
        return await readFile(outputPath);
    } finally {
        await unlink(inputPath).catch(() => {});
        await unlink(outputPath).catch(() => {});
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
        await runFfmpeg([
            '-i', opusPath,
            '-vn',
            '-ac', '1',
            '-ar', '8000',
            '-f', 'f32le',
            '-y', rawPath,
        ], { timeoutMs: 300_000 });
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
export async function convertToVoiceNote(input) {
    const id = randomBytes(8).toString('hex');
    const inputPath = join(tmpdir(), `itsuki-vn-${id}`);
    const outputPath = `${inputPath}.ogg`;
    const rawPath = `${inputPath}.f32`;
    await writeFile(inputPath, input);
    try {
        if (!(await hasAudioStream(inputPath))) {
            return null;
        }
        await runFfmpeg([
            '-i', inputPath,
            '-vn',
            '-c:a', 'libopus',
            '-b:a', '32k',
            '-ar', '48000',
            '-ac', '1',
            '-y', outputPath,
        ], { timeoutMs: 300_000 });
        const audio = await readFile(outputPath);
        const waveform = await computeWaveform(outputPath, rawPath);
        return { audio, waveform };
    } finally {
        await unlink(inputPath).catch(() => {});
        await unlink(outputPath).catch(() => {});
        await unlink(rawPath).catch(() => {});
    }
}

/**
 * Send photos as one album; a single photo goes direct. Returns
 * how many photos were delivered, so the caller can fall back to
 * individual sends when an album delivers none.
 *
 * @param {import('../core/context.js').MessageContext} m - Message context.
 * @param {Buffer[]} photos - Photo bytes.
 * @returns {Promise<number>} Delivered count.
 */

/**
 * Make the small JPEG thumbnail WhatsApp shows as a preview.
 * Baileys only computes one when sharp or jimp is installed;
 * neither is, so ffmpeg does it. Failure returns undefined and
 * the photo still sends, just without a preview.
 *
 * @param {Buffer} bytes - Image bytes.
 * @returns {Promise<string|undefined>} Base64 JPEG thumbnail.
 */
export async function makeThumbnail(bytes, width = 32) {
    try {
        const thumbnail = await resizeJpegMaxEdge(bytes, width, 60);
        return thumbnail.toString('base64');
    } catch {
        return undefined;
    }
}

const FILE_MIMETYPES = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    mp4: 'video/mp4',
    mkv: 'video/x-matroska',
    mov: 'video/quicktime',
    avi: 'video/x-msvideo',
    webm: 'video/webm',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
    flac: 'audio/flac',
    pdf: 'application/pdf',
    zip: 'application/zip',
    apk: 'application/vnd.android.package-archive',
    rar: 'application/vnd.rar',
    '7z': 'application/x-7z-compressed',
    tar: 'application/x-tar',
    gz: 'application/gzip',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    txt: 'text/plain',
};

/**
 * Send a downloaded file as its natural WhatsApp type: image,
 * video, audio, sticker (WebP), or document for everything else.
 *
 * @param {import('../core/context.js').MessageContext} m - Message context.
 * @param {{name: string, bytes: Buffer}} file - File to send.
 * @param {string} [caption] - Caption for image, video, and document.
 */
export async function sendFileByType(m, file, caption) {
    const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
    const mimetype = FILE_MIMETYPES[extension] ?? 'application/octet-stream';
    if (extension === 'webp') {
        await m.reply({ sticker: file.bytes });
        return;
    }
    if (mimetype.startsWith('image/')) {
        await m.reply({ image: file.bytes, caption });
        return;
    }
    if (mimetype.startsWith('video/')) {
        await m.reply({ video: file.bytes, caption, mimetype: 'video/mp4' });
        return;
    }
    if (mimetype.startsWith('audio/')) {
        await m.reply({ audio: file.bytes, mimetype });
        return;
    }
    await m.reply({ document: file.bytes, fileName: file.name, mimetype, caption });
}

/**
 * Send images and videos as one WhatsApp album. Each item is
 * `{ type: 'image' | 'video', bytes, gifPlayback? }`; the album
 * container declares the expected counts and every child carries
 * the MEDIA_ALBUM association. One failed child does not stop the
 * rest. Note: GIF-playback videos inside an album render as ghosts
 * in WhatsApp (verified 2026-12-17), so callers send those
 * individually for now.
 *
 * @param {import('../core/context.js').MessageContext} m - Message context.
 * @param {Array<{ type: string, bytes: Buffer, gifPlayback?: boolean }>} items - Album children.
 * @returns {Promise<number>} How many children were sent.
 */
export async function sendMediaAlbum(m, items) {
    const albumMessage = await m.reply({
        album: {
            expectedImageCount: items.filter((item) => item.type === 'image').length,
            expectedVideoCount: items.filter((item) => item.type === 'video').length,
        },
    });
    const parentKey = albumMessage?.key;
    if (!parentKey) {
        throw new Error('album container returned no key');
    }
    const thumbnails = await Promise.all(items.map((item) => (
        item.type === 'video' ? undefined : makeThumbnail(item.bytes)
    )));
    const results = await Promise.allSettled(items.map((item, index) => (
        item.type === 'video'
            ? m.reply({
                video: item.bytes,
                gifPlayback: item.gifPlayback === true,
                association: { type: 'MEDIA_ALBUM', parent: parentKey },
            })
            : m.reply({
                image: item.bytes,
                jpegThumbnail: thumbnails[index],
                association: { type: 'MEDIA_ALBUM', parent: parentKey },
            })
    )));
    return results.filter((result) => result.status === 'fulfilled').length;
}

export async function sendAlbum(m, photos) {
    if (photos.length === 1) {
        await m.reply({ image: photos[0], jpegThumbnail: await makeThumbnail(photos[0]) });
        return 1;
    }
    const albumMessage = await m.reply({ album: { expectedImageCount: photos.length } });
    const parentKey = albumMessage?.key;
    if (!parentKey) {
        throw new Error('album container returned no key');
    }
    const thumbnails = await Promise.all(photos.map((bytes) => makeThumbnail(bytes)));
    const results = await Promise.allSettled(photos.map((bytes, index) => (
        m.reply({ image: bytes, jpegThumbnail: thumbnails[index], association: { type: 'MEDIA_ALBUM', parent: parentKey } })
    )));
    return results.filter((result) => result.status === 'fulfilled').length;
}

/**
 * Convert media bytes to MP3 and send it as the audio version of
 * a download, or note the failure.
 *
 * @param {import('../core/context.js').MessageContext} m - Message context.
 * @param {Buffer} bytes - Video or audio bytes to convert.
 */
export async function sendAudioVersion(m, bytes) {
    try {
        const audio = await convertToMp3(bytes);
        // Baileys defaults an audio message without mimetype to opus,
        // which WhatsApp renders as a voice note; the MP3 label keeps
        // it a regular audio file WhatsApp will play.
        await m.reply({ audio, mimetype: 'audio/mpeg' });
    } catch {
        await m.reply('Versi audionya gagal dibuat.');
    }
}

/**
 * Count with Indonesian thousand separators, a rounded label when
 * the exact number is unavailable, or null.
 *
 * @param {number|string|null|undefined} value - Exact count.
 * @param {string|null} [label] - Rounded label fallback.
 * @returns {string|null}
 */
export function formatCount(value, label = null) {
    if (typeof value === 'number') {
        return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    }
    if (typeof label === 'string' && label !== '') {
        return label;
    }
    if (typeof value === 'string' && value !== '') {
        return value;
    }
    return null;
}

/**
 * Date in WIB as "D Mon YYYY" from an ISO timestamp or Unix
 * seconds, or null when unusable.
 *
 * @param {string|number} value - ISO timestamp or Unix seconds.
 * @returns {string|null}
 */
export function formatDateWib(value) {
    let date;
    if (typeof value === 'number') {
        date = new Date((value + 7 * 3600) * 1000);
    } else if (typeof value === 'string') {
        date = new Date(new Date(value).getTime() + WIB_OFFSET_MS);
    } else {
        return null;
    }
    if (Number.isNaN(date.getTime())) {
        return null;
    }
    return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/**
 * Date as "D Mon YYYY" from a YYYY-MM-DD string, the string
 * itself when it has another shape, or null.
 *
 * @param {string} postedDate - Date string.
 * @returns {string|null}
 */
export function formatPostedDate(postedDate) {
    if (typeof postedDate !== 'string') {
        return null;
    }
    const match = postedDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) {
        return postedDate;
    }
    const month = MONTHS[Number(match[2]) - 1];
    if (!month) {
        return postedDate;
    }
    return `${Number(match[3])} ${month} ${match[1]}`;
}

/**
 * Media caption: the post text over an info line, capped at
 * MAX_MEDIA_CAPTION by truncating the text and keeping the info
 * line whole. Undefined when there is nothing to say.
 *
 * @param {string|null|undefined} text - Post text.
 * @param {string} infoLine - Info line, possibly empty.
 * @returns {string|undefined}
 */
export function buildMediaCaption(text, infoLine) {
    if (!text) {
        return infoLine === '' ? undefined : infoLine;
    }
    if (infoLine === '') {
        return text.length > MAX_MEDIA_CAPTION ? `${text.slice(0, MAX_MEDIA_CAPTION - 1)}…` : text;
    }
    const full = `${text}\n\n${infoLine}`;
    if (full.length <= MAX_MEDIA_CAPTION) {
        return full;
    }
    const room = MAX_MEDIA_CAPTION - infoLine.length - 3;
    if (room <= 0) {
        return infoLine;
    }
    return `${text.slice(0, room)}…\n\n${infoLine}`;
}

/**
 * Text caption: the full post text over an info line, uncapped.
 * Undefined when there is nothing to say.
 *
 * @param {string|null|undefined} text - Post text.
 * @param {string} infoLine - Info line, possibly empty.
 * @returns {string|undefined}
 */
export function buildTextCaption(text, infoLine) {
    if (!text) {
        return infoLine === '' ? undefined : infoLine;
    }
    return infoLine === '' ? text : `${text}\n\n${infoLine}`;
}
