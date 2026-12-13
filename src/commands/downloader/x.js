import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadScraper } from '../../scrapers/index.js';

const FFMPEG_TIMEOUT_MS = 60_000;
const FFMPEG_MAX_BUFFER = 10 * 1024 * 1024;
const STATUS_URL_PATTERN = /https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\/[^\s]+/i;
const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * Find the first X/Twitter link in a text, tolerating trailing
 * punctuation from chat formatting.
 *
 * @param {string} [text] - Text to search.
 * @returns {string|null} The link, or null when none is found.
 */
function findStatusUrl(text) {
    const match = (text ?? '').match(STATUS_URL_PATTERN);
    if (!match) {
        return null;
    }
    return match[0].replace(/[.,);!?]+$/, '');
}

/**
 * Download a media file with retries on transient transport failures.
 * HTTP statuses are answers, not retries: a non-200 response fails.
 *
 * @param {string} url - Media URL to fetch.
 * @returns {Promise<Buffer>} The file bytes.
 */
async function fetchBytes(url) {
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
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
 * Convert video bytes to MP3 audio with the system ffmpeg,
 * mirroring the sticker conversion's temp-file handling.
 *
 * @param {Buffer} input - Video bytes.
 * @returns {Promise<Buffer>} MP3 bytes.
 */
async function convertToMp3(input) {
    const id = randomBytes(8).toString('hex');
    const inputPath = join(tmpdir(), `itsuki-x-${id}`);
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
 * Send the audio version of a video, converted from the downloaded
 * video bytes, or a short note when no audio could be produced.
 * X serves no separate audio file for videos.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {Buffer} videoBytes - Video bytes already downloaded.
 */
async function sendAudio(m, videoBytes) {
    try {
        const audio = await convertToMp3(videoBytes);
        // Baileys defaults an audio message without mimetype to opus,
        // which WhatsApp renders as a voice note; audio/mp4 keeps it
        // a regular audio file.
        await m.reply({ audio, mimetype: 'audio/mp4' });
    } catch {
        await m.reply('Versi audionya gagal dibuat.');
    }
}

/**
 * Re-encode a video to a normalized H.264 MP4. X's GIF transcodes
 * carry container structures (an edit list with a start offset,
 * composition offsets, a 1/100 timescale) that WhatsApp's player
 * rejects ("file video bermasalah") even though the file decodes
 * cleanly; the re-encode resets timestamps, drops B-frames and the
 * edit list, and normalizes the container.
 *
 * @param {Buffer} input - Video bytes.
 * @returns {Promise<Buffer>} Re-encoded MP4 bytes.
 */
async function reencodeVideo(input) {
    const id = randomBytes(8).toString('hex');
    const inputPath = join(tmpdir(), `itsuki-x-re-${id}`);
    const outputPath = `${inputPath}.mp4`;
    await writeFile(inputPath, input);
    try {
        await runFfmpeg([
            '-i', inputPath,
            '-vf', 'setpts=PTS-STARTPTS',
            '-c:v', 'libx264',
            '-preset', 'veryfast',
            '-crf', '23',
            '-pix_fmt', 'yuv420p',
            '-bf', '0',
            '-an',
            '-movflags', '+faststart',
            '-use_editlist', '0',
            '-y', outputPath,
        ]);
        return await readFile(outputPath);
    } finally {
        await unlink(inputPath).catch(() => {});
        await unlink(outputPath).catch(() => {});
    }
}

/**
 * GIF-sourced videos are re-encoded before sending; regular videos
 * are sent as downloaded. A failed re-encode falls back to the
 * original bytes rather than failing the whole download.
 *
 * @param {object} video - Video entry from the scraper.
 * @param {Buffer} bytes - Downloaded video bytes.
 * @returns {Promise<Buffer>} Bytes to send.
 */
async function prepareVideoBytes(video, bytes) {
    if (video?.type !== 'animated_gif') {
        return bytes;
    }
    try {
        return await reencodeVideo(bytes);
    } catch {
        return bytes;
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
 * Format a count for display: exact numbers grouped with dots,
 * nothing when unknown. Reposts, views, bookmarks, and quotes are
 * absent from the source and stay omitted.
 *
 * @param {number|string|null|undefined} value - Exact count.
 * @returns {string|null} The display text, or null.
 */
function formatCount(value) {
    if (typeof value === 'number') {
        return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    }
    if (typeof value === 'string' && value !== '') {
        return value;
    }
    return null;
}

/**
 * Format an ISO timestamp as an Indonesian short date in WIB.
 * Anything unparsable yields null.
 *
 * @param {string|null|undefined} createdAt - ISO timestamp.
 * @returns {string|null} The display date, or null.
 */
function formatDate(createdAt) {
    if (typeof createdAt !== 'string') {
        return null;
    }
    const date = new Date(new Date(createdAt).getTime() + WIB_OFFSET_MS);
    if (Number.isNaN(date.getTime())) {
        return null;
    }
    return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/**
 * Info line: handle, like and reply counts, and posted date.
 * Empty when nothing is known.
 *
 * @param {object} result - Tweet data from the scraper.
 * @returns {string} The info line, possibly empty.
 */
function buildInfoLine(result) {
    const parts = [];
    const author = result?.author;
    if (author?.screenName) {
        parts.push(`@${author.screenName}`);
    } else if (author?.name) {
        parts.push(author.name);
    }
    const counts = result?.counts;
    const likes = formatCount(counts?.likes);
    if (likes) {
        parts.push(`Suka ${likes}`);
    }
    const replies = formatCount(counts?.replies);
    if (replies) {
        parts.push(`Balasan ${replies}`);
    }
    const date = formatDate(result?.createdAt);
    if (date) {
        parts.push(date);
    }
    return parts.join(' • ');
}

const MAX_MEDIA_CAPTION = 1000;

/**
 * Media caption: the tweet's own text first, then the info line.
 * The info line is always kept; when the whole caption would exceed
 * the limit, the text is cut with an ellipsis. Without text, only
 * the info line remains.
 *
 * @param {object} result - Tweet data from the scraper.
 * @returns {string|undefined} The caption, or undefined when empty.
 */
function buildMediaCaption(result) {
    const infoLine = buildInfoLine(result);
    const text = result?.text;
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
 * Caption text for the message that follows a photo album. A text
 * message carries no media-caption limit, so the full text is kept.
 *
 * @param {object} result - Tweet data from the scraper.
 * @returns {string|undefined} The text, or undefined when empty.
 */
function buildTextCaption(result) {
    const infoLine = buildInfoLine(result);
    const text = result?.text;
    if (!text) {
        return infoLine === '' ? undefined : infoLine;
    }
    return infoLine === '' ? text : `${text}\n\n${infoLine}`;
}

/**
 * Send photos as one album: an album container first, then each photo
 * associated with it. Returns the number of photos sent. A single
 * photo is sent directly; an album of one is pointless. Throws when
 * the container itself cannot be sent, so the caller can fall back to
 * individual sends.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {Buffer[]} photos - Photo bytes in post order.
 * @returns {Promise<number>} Photos sent.
 */
async function sendAlbum(m, photos) {
    if (photos.length === 1) {
        await m.reply({ image: photos[0] });
        return 1;
    }
    const albumMessage = await m.reply({ album: { expectedImageCount: photos.length } });
    const parentKey = albumMessage?.key;
    if (!parentKey) {
        throw new Error('album container returned no key');
    }
    let sent = 0;
    for (const bytes of photos) {
        try {
            await m.reply({ image: bytes, association: { type: 'MEDIA_ALBUM', parent: parentKey } });
            sent++;
        } catch {
            // One failed photo must not stop the rest.
        }
    }
    return sent;
}

/**
 * MP4 variants of a video, highest bitrate first. HLS playlists are
 * not sendable as video and are excluded.
 *
 * @param {object} video - Video entry from the scraper.
 * @returns {object[]} MP4 variants, best first.
 */
function mp4Variants(video) {
    const variants = (video?.variants ?? []).filter((variant) =>
        (variant?.contentType ?? variant?.content_type) === 'video/mp4' && typeof variant?.url === 'string');
    return variants.sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
}

/**
 * Download the first reachable MP4 variant, highest bitrate first.
 * Throws the last error when every variant fails, or when the video
 * has no MP4 variant at all.
 *
 * @param {object} video - Video entry from the scraper.
 * @returns {Promise<Buffer>} The video bytes.
 */
async function downloadBestVideo(video) {
    const variants = mp4Variants(video);
    let lastError;
    for (const variant of variants) {
        try {
            return await fetchBytes(variant.url);
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError ?? new Error('video tidak memiliki varian MP4 yang bisa diunduh');
}

async function runChecked(m, url) {
    const { normalizeStatusUrl, fetchTweetData } = await loadScraper('x');
    try {
        normalizeStatusUrl(url);
    } catch {
        await m.reply('Gagal mengunduh: tautan ini bukan link postingan X.');
        return;
    }
    const result = await fetchTweetData(url);
    if (!result.ok) {
        if (result.tombstone || result.pageHead?.ageRestricted) {
            await m.reply('Postingan ini tidak bisa diakses tanpa login.');
        } else {
            await m.reply('Gagal mengunduh: X tidak mengembalikan data untuk tautan ini.');
        }
        return;
    }
    const images = result.media?.images ?? [];
    const videos = result.media?.videos ?? [];
    if (images.length > 1) {
        const photos = [];
        for (const image of images) {
            try {
                photos.push(await fetchBytes(image.url));
            } catch {
                // One failed photo must not stop the rest.
            }
        }
        let sent = 0;
        if (photos.length > 0) {
            try {
                sent = await sendAlbum(m, photos);
            } catch {
                sent = 0;
            }
            if (sent === 0) {
                // The album delivered nothing; fall back to individual sends.
                for (const bytes of photos) {
                    try {
                        await m.reply({ image: bytes });
                        sent++;
                    } catch {
                        // One failed photo must not stop the rest.
                    }
                }
            }
        }
        let videoSent = false;
        for (const video of videos) {
            try {
                const bytes = await prepareVideoBytes(video, await downloadBestVideo(video));
                await m.reply({ video: bytes, gifPlayback: video.type === 'animated_gif' });
                videoSent = true;
            } catch {
                // One failed video must not stop the rest.
            }
        }
        if (sent === 0 && !videoSent) {
            await m.reply('Gagal mengunduh: medianya tidak bisa diambil dari situs.');
            return;
        }
        const textCaption = buildTextCaption(result);
        if (textCaption) {
            await m.reply(textCaption);
        }
        return;
    }
    // Animated GIFs are re-encoded before sending: X's GIF transcodes
    // are rejected by WhatsApp's player although they decode cleanly.
    if (videos.length > 0) {
        const video = videos[0];
        const bytes = await prepareVideoBytes(video, await downloadBestVideo(video));
        await m.reply({
            video: bytes,
            caption: buildMediaCaption(result),
            gifPlayback: video.type === 'animated_gif',
        });
        if (video.type !== 'animated_gif') {
            await sendAudio(m, bytes);
        }
        return;
    }
    if (images.length === 1) {
        const bytes = await fetchBytes(images[0].url);
        await m.reply({ image: bytes, caption: buildMediaCaption(result) });
        return;
    }
    const textCaption = buildTextCaption(result);
    if (textCaption) {
        await m.reply(textCaption);
        return;
    }
    await m.reply('Gagal mengunduh: medianya tidak bisa diambil dari situs.');
}

export default {
    name: 'x',
    aliases: ['twitter'],
    description: 'Unduh foto atau video postingan X/Twitter, plus versi audio untuk video.',
    category: 'downloader',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, { text = '' } = {}) {
        const url = findStatusUrl(text) ?? findStatusUrl(m.quoted?.text ?? '');
        if (!url) {
            await m.reply('Kirim .x <link postingan X>, atau reply pesan berisi link X dengan .x.');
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
