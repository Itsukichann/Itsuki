import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadScraper } from '../../scrapers/index.js';

const FFMPEG_TIMEOUT_MS = 300_000;
const FFMPEG_MAX_BUFFER = 10 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 600_000;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const PARALLEL_MIN_BYTES = 1024 * 1024;
const PARALLEL_CHUNK_BYTES = 4 * 1024 * 1024;
const PARALLEL_CONNECTIONS = 8;
const MAX_MEDIA_CAPTION = 1000;
const VIDEO_URL_PATTERN =
    /https?:\/\/(?:(?:www|m|music)\.)?youtube\.com\/[^\s]+|https?:\/\/youtu\.be\/[^\s]+/i;
const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const PROGRESSIVE_ITAGS = new Set(['18', '22']);

/**
 * Find the first YouTube link in a text, tolerating trailing
 * punctuation from chat formatting.
 *
 * @param {string} [text] - Text to search.
 * @returns {string|null} The link, or null when none is found.
 */
function findVideoUrl(text) {
    const match = (text ?? '').match(VIDEO_URL_PATTERN);
    if (!match) {
        return null;
    }
    return match[0].replace(/[.,);!?]+$/, '');
}

/**
 * Download a media file with retries on transient transport failures.
 * HTTP statuses are answers, not retries: a non-200 response fails.
 * When the size is known, the file is fetched in parallel ranged
 * chunks: googlevideo throttles a single full-file connection to
 * roughly 190 KB/s, while ranged requests are not throttled, so a
 * 20 MB video drops from over 100 seconds to under one. Any chunk
 * failure falls back to the plain single download.
 *
 * @param {string} url - Media URL to fetch.
 * @param {number|null} [size] - Expected size in bytes, when known.
 * @returns {Promise<Buffer>} The file bytes.
 */
async function fetchBytes(url, size = null) {
    if (typeof size === 'number' && size > PARALLEL_MIN_BYTES) {
        try {
            return await fetchBytesParallel(url, size);
        } catch {
            // Fall through to the single download below.
        }
    }
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const res = await fetch(url, {
                headers: { 'User-Agent': USER_AGENT },
                signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
            });
            if (!res.ok) {
                throw new Error(`media tidak bisa diunduh (status ${res.status})`);
            }
            return Buffer.from(await res.arrayBuffer());
        } catch (error) {
            lastError = error;
            if (attempt < 2) {
                await new Promise((resolve) => setTimeout(resolve, 1200 * (attempt + 1)));
            }
        }
    }
    throw lastError;
}

/**
 * Fetch a file as parallel ranged chunks and assemble it in order.
 * Throws when any chunk fails after retries or the assembled length
 * does not match the expected size.
 *
 * @param {string} url - Media URL to fetch.
 * @param {number} size - Expected size in bytes.
 * @returns {Promise<Buffer>} The file bytes.
 */
async function fetchBytesParallel(url, size) {
    const ranges = [];
    for (let start = 0; start < size; start += PARALLEL_CHUNK_BYTES) {
        ranges.push([start, Math.min(size - 1, start + PARALLEL_CHUNK_BYTES - 1)]);
    }
    const chunks = new Array(ranges.length);
    let next = 0;
    async function worker() {
        while (next < ranges.length) {
            const index = next++;
            const [start, end] = ranges[index];
            let lastError;
            for (let attempt = 0; attempt < 3; attempt++) {
                try {
                    const res = await fetch(url, {
                        headers: { 'User-Agent': USER_AGENT, Range: `bytes=${start}-${end}` },
                        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
                    });
                    if (res.status !== 206) {
                        throw new Error(`media tidak bisa diunduh (status ${res.status})`);
                    }
                    chunks[index] = Buffer.from(await res.arrayBuffer());
                    lastError = null;
                    break;
                } catch (error) {
                    lastError = error;
                    if (attempt < 2) {
                        await new Promise((resolve) => setTimeout(resolve, 1200 * (attempt + 1)));
                    }
                }
            }
            if (lastError) {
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

/**
 * Mux separate video and audio bytes into one MP4 by stream copy.
 * The adaptive formats above 360p carry no audio track, so the
 * audio file has to be joined back before sending.
 *
 * @param {Buffer} videoBytes - Video-only MP4 bytes.
 * @param {Buffer} audioBytes - Audio bytes (m4a or weba).
 * @returns {Promise<Buffer>} Muxed MP4 bytes.
 */
async function muxVideoAudio(videoBytes, audioBytes) {
    const id = randomBytes(8).toString('hex');
    const videoPath = join(tmpdir(), `itsuki-youtube-${id}-video`);
    const audioPath = join(tmpdir(), `itsuki-youtube-${id}-audio`);
    const outputPath = join(tmpdir(), `itsuki-youtube-${id}.mp4`);
    await writeFile(videoPath, videoBytes);
    await writeFile(audioPath, audioBytes);
    try {
        await runFfmpeg([
            '-i', videoPath,
            '-i', audioPath,
            '-c', 'copy',
            '-movflags', '+faststart',
            '-y', outputPath,
        ]);
        return await readFile(outputPath);
    } finally {
        await unlink(videoPath).catch(() => {});
        await unlink(audioPath).catch(() => {});
        await unlink(outputPath).catch(() => {});
    }
}

/**
 * Convert audio bytes to MP3 with the system ffmpeg.
 *
 * @param {Buffer} input - Audio bytes.
 * @returns {Promise<Buffer>} MP3 bytes.
 */
async function convertToMp3(input) {
    const id = randomBytes(8).toString('hex');
    const inputPath = join(tmpdir(), `itsuki-youtube-${id}`);
    const outputPath = `${inputPath}.mp3`;
    await writeFile(inputPath, input);
    try {
        await runFfmpeg([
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

/**
 * Set or clear the processing reaction on the command message.
 * The reaction is cosmetic only; a failed react must never break
 * the download.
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

/**
 * Title and channel from YouTube oEmbed, used when the backend
 * returns them empty. Fail-soft: any failure yields nulls.
 *
 * @param {string} canonicalUrl - Watch URL of the video.
 * @returns {Promise<{title: string|null, author: string|null}>}
 */
async function fetchOEmbed(canonicalUrl) {
    try {
        const res = await fetch(
            `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
            { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(30_000) },
        );
        if (!res.ok) {
            return { title: null, author: null };
        }
        const data = await res.json();
        return { title: data?.title ?? null, author: data?.author_name ?? null };
    } catch {
        return { title: null, author: null };
    }
}

/**
 * Whether a format already carries its audio track. The progressive
 * itags are the only ones that do; the adaptive formats are
 * video-only and need muxing.
 *
 * @param {object} format - Video format from the scraper.
 * @returns {boolean}
 */
function isProgressive(format) {
    try {
        return PROGRESSIVE_ITAGS.has(new URL(format.url).searchParams.get('itag'));
    } catch {
        return false;
    }
}

function qualityNumber(format) {
    const parsed = Number.parseInt(format?.quality, 10);
    return Number.isNaN(parsed) ? 0 : parsed;
}

function bitrateNumber(format) {
    const parsed = Number.parseInt(format?.bitrateText, 10);
    return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Best usable audio format: unlocked with a URL, m4a first because
 * it muxes into MP4 by stream copy, then highest bitrate.
 *
 * @param {object[]} audios - Audio formats from the scraper.
 * @returns {object|null}
 */
function pickAudio(audios) {
    const usable = (audios ?? []).filter((audio) => !audio.locked && audio.url);
    usable.sort((a, b) => {
        const aM4a = a.extension === 'm4a' ? 0 : 1;
        const bM4a = b.extension === 'm4a' ? 0 : 1;
        return aM4a - bM4a || bitrateNumber(b) - bitrateNumber(a);
    });
    return usable[0] ?? null;
}

/**
 * Duration as `m:ss` or `h:mm:ss`, or null when unknown.
 *
 * @param {number|null|undefined} seconds - Duration in seconds.
 * @returns {string|null}
 */
function formatDuration(seconds) {
    if (typeof seconds !== 'number' || seconds <= 0) {
        return null;
    }
    const total = Math.round(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = total % 60;
    const mm = hours > 0 ? String(minutes).padStart(2, '0') : String(minutes);
    const ss = String(rest).padStart(2, '0');
    return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

function formatSize(bytes) {
    return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

/**
 * Media caption: the video title first, then the info line with
 * channel, duration, and quality. The info line is always kept;
 * an overlong title is cut with an ellipsis.
 *
 * @param {object} meta - Title, author, duration, quality.
 * @returns {string|undefined} The caption, or undefined when empty.
 */
function buildCaption(meta) {
    const parts = [];
    if (meta.author) {
        parts.push(meta.author);
    }
    const duration = formatDuration(meta.durationSeconds);
    if (duration) {
        parts.push(duration);
    }
    if (meta.quality) {
        parts.push(meta.quality);
    }
    const infoLine = parts.join(' • ');
    if (!meta.title) {
        return infoLine === '' ? undefined : infoLine;
    }
    if (infoLine === '') {
        return meta.title.length > MAX_MEDIA_CAPTION
            ? `${meta.title.slice(0, MAX_MEDIA_CAPTION - 1)}…`
            : meta.title;
    }
    const full = `${meta.title}\n\n${infoLine}`;
    if (full.length <= MAX_MEDIA_CAPTION) {
        return full;
    }
    const room = MAX_MEDIA_CAPTION - infoLine.length - 3;
    if (room <= 0) {
        return infoLine;
    }
    return `${meta.title.slice(0, room)}…\n\n${infoLine}`;
}

/**
 * Send the MP3 version from the downloaded audio bytes, or a short
 * note when conversion fails.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {Buffer} audioBytes - Audio bytes already downloaded.
 */
async function sendAudio(m, audioBytes) {
    try {
        const audio = await convertToMp3(audioBytes);
        // Baileys defaults an audio message without mimetype to opus,
        // which WhatsApp renders as a voice note; audio/mp4 keeps it
        // a regular audio file.
        await m.reply({ audio, mimetype: 'audio/mp4' });
    } catch {
        await m.reply('Versi audionya gagal dibuat.');
    }
}

async function runChecked(m, url) {
    const { fetchYoutubeFormats, normalizeYoutubeUrl } = await loadScraper('ytultra');
    let canonicalUrl;
    try {
        canonicalUrl = normalizeYoutubeUrl(url).canonicalUrl;
    } catch {
        await m.reply('Gagal mengunduh: tautan ini bukan link video YouTube.');
        return;
    }
    const result = await fetchYoutubeFormats(url);
    if (!result.ok) {
        await m.reply(`Gagal mengunduh: ${result.error ?? 'terjadi kesalahan.'}`);
        return;
    }

    let title = result.title ?? null;
    let author = null;
    if (!title) {
        const oembed = await fetchOEmbed(canonicalUrl);
        title = oembed.title;
        author = oembed.author;
    }

    const audio = pickAudio(result.audios);
    const candidates = (result.videos ?? [])
        .filter((video) => !video.locked && video.url)
        .sort((a, b) => qualityNumber(b) - qualityNumber(a));

    let audioBytes = null;
    const getAudioBytes = async () => {
        if (!audioBytes && audio) {
            audioBytes = await fetchBytes(audio.url, audio.size ?? null);
        }
        return audioBytes;
    };

    let sent = false;
    let smallestTotal = null;
    let lastError = null;
    for (const candidate of candidates) {
        const progressive = isProgressive(candidate);
        if (!progressive && !audio) {
            continue;
        }
        const knownTotal = typeof candidate.size === 'number'
            ? candidate.size + (progressive ? 0 : (audio?.size ?? 0))
            : null;
        if (knownTotal !== null) {
            smallestTotal = smallestTotal === null ? knownTotal : Math.min(smallestTotal, knownTotal);
            if (knownTotal > MAX_VIDEO_BYTES) {
                continue;
            }
        }
        try {
            const videoBytes = await fetchBytes(candidate.url, candidate.size ?? null);
            const bytes = progressive
                ? videoBytes
                : await muxVideoAudio(videoBytes, await getAudioBytes());
            if (bytes.length > MAX_VIDEO_BYTES) {
                smallestTotal = smallestTotal === null
                    ? bytes.length
                    : Math.min(smallestTotal, bytes.length);
                continue;
            }
            await m.reply({
                video: bytes,
                caption: buildCaption({
                    title,
                    author,
                    durationSeconds: result.durationSeconds,
                    quality: candidate.quality,
                }),
            });
            sent = true;
            break;
        } catch (error) {
            lastError = error;
        }
    }

    if (!sent) {
        if (candidates.length > 0 && lastError === null && smallestTotal !== null) {
            await m.reply(
                `Videonya terlalu besar untuk dikirim: kualitas terkecil saja ${formatSize(smallestTotal)}, batasnya 100 MB.`,
            );
        } else {
            await m.reply(`Gagal mengunduh: ${lastError?.message ?? 'medianya tidak bisa diambil dari situs.'}`);
        }
    }

    if (audio) {
        try {
            await sendAudio(m, await getAudioBytes());
        } catch {
            await m.reply('Versi audionya gagal dibuat.');
        }
    } else if (sent) {
        await m.reply('Versi audionya tidak tersedia.');
    }
}

export default {
    name: 'youtube',
    aliases: ['yt', 'ytdl'],
    description: 'Unduh video YouTube sampai 720p, plus versi audio MP3.',
    category: 'downloader',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, { text = '' } = {}) {
        const url = findVideoUrl(text) ?? findVideoUrl(m.quoted?.text ?? '');
        if (!url) {
            await m.reply('Kirim .youtube <link YouTube>, atau reply pesan berisi link YouTube dengan .youtube.');
            return;
        }
        await setProcessing(m, true);
        try {
            await runChecked(m, url);
        } catch (error) {
            await m.reply(`Gagal mengunduh: ${error?.message ?? 'terjadi kesalahan.'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
