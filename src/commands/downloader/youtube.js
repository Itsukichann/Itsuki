/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { randomBytes } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadScraper } from '../../scrapers/index.js';
import {
    buildMediaCaption,
    fetchBytes,
    findUrl,
    runFfmpeg,
    sendAudioVersion,
    setProcessing,
    USER_AGENT,
} from '../../lib/media-helpers.js';

const FFMPEG_TIMEOUT_MS = 300_000;
const DOWNLOAD_TIMEOUT_MS = 600_000;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const VIDEO_URL_PATTERN =
    /https?:\/\/(?:(?:www|m|music)\.)?youtube\.com\/[^\s]+|https?:\/\/youtu\.be\/[^\s]+/i;
const PROGRESSIVE_ITAGS = new Set(['18', '22']);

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
    return buildMediaCaption(meta.title, infoLine);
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
            audioBytes = await fetchBytes(audio.url, { size: audio.size ?? null, timeoutMs: DOWNLOAD_TIMEOUT_MS });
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
            const videoBytes = await fetchBytes(candidate.url, { size: candidate.size ?? null, timeoutMs: DOWNLOAD_TIMEOUT_MS });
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
            await sendAudioVersion(m, await getAudioBytes());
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
        const url = findUrl(text, VIDEO_URL_PATTERN) ?? findUrl(m.quoted?.text ?? '', VIDEO_URL_PATTERN);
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
