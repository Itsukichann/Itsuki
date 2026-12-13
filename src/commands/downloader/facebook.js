import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadScraper } from '../../scrapers/index.js';

const FFMPEG_TIMEOUT_MS = 60_000;
const FFMPEG_MAX_BUFFER = 10 * 1024 * 1024;
const POST_URL_PATTERN = /https?:\/\/(?:www\.|m\.|web\.)?facebook\.com\/[^\s]+/i;
const MAX_MEDIA_CAPTION = 1000;

/**
 * Find the first Facebook link in a text, tolerating trailing
 * punctuation from chat formatting.
 *
 * @param {string} [text] - Text to search.
 * @returns {string|null} The link, or null when none is found.
 */
function findPostUrl(text) {
    const match = (text ?? '').match(POST_URL_PATTERN);
    if (!match) {
        return null;
    }
    return match[0].replace(/[.,);!?]+$/, '');
}

/**
 * Download a media file with retries on transient transport failures.
 * HTTP statuses are answers, not retries: a non-200 response fails.
 * Lookaside image hosts serve the real file only to the crawler UA,
 * so the caller picks the UA per URL.
 *
 * @param {string} url - Media URL to fetch.
 * @param {string} userAgent - User-Agent header to send.
 * @returns {Promise<Buffer>} The file bytes.
 */
async function fetchBytes(url, userAgent) {
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const res = await fetch(url, { headers: { 'User-Agent': userAgent } });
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
 * True when the bytes start with a known image signature. A
 * wrong-UA download of a lookaside URL returns a 200 HTML page;
 * this keeps such a page from being sent as a photo.
 *
 * @param {Buffer} bytes - Downloaded bytes.
 * @returns {boolean} True for JPEG, PNG, GIF, or WebP.
 */
function isImageBytes(bytes) {
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return true;
    }
    if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
        return true;
    }
    if (bytes.length >= 4 && bytes.toString('ascii', 0, 4) === 'GIF8') {
        return true;
    }
    return bytes.length >= 12
        && bytes.toString('ascii', 0, 4) === 'RIFF'
        && bytes.toString('ascii', 8, 12) === 'WEBP';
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
    const inputPath = join(tmpdir(), `itsuki-fb-${id}`);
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
 * Facebook serves no separate audio file for reels.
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
 * rounded labels passed through, nothing when unknown.
 *
 * @param {number|string|null|undefined} value - Exact count or label.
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
 * Info line: author and counts. Reel counts are rounded labels
 * from the page title; post counts are the exact integers the
 * embed renders, falling back to their labels.
 *
 * @param {object} result - Facebook data from the scraper.
 * @returns {string} The info line, possibly empty.
 */
function buildInfoLine(result) {
    const parts = [];
    const author = result?.author;
    if (author?.name) {
        parts.push(author.name);
    } else if (author?.handle) {
        parts.push(author.handle);
    }
    const counts = result?.counts;
    const labels = result?.countsLabels ?? {};
    if (result?.type === 'reel') {
        const views = formatCount(labels.views);
        if (views) {
            parts.push(`Dilihat ${views}`);
        }
        const reactions = formatCount(labels.reactions);
        if (reactions) {
            parts.push(`${reactions} reaksi`);
        }
    } else {
        const likes = formatCount(counts?.likes ?? labels.likes);
        if (likes) {
            parts.push(`Suka ${likes}`);
        }
        const comments = formatCount(counts?.comments ?? labels.comments);
        if (comments) {
            parts.push(`Komentar ${comments}`);
        }
        const shares = formatCount(counts?.shares ?? labels.shares);
        if (shares) {
            parts.push(`Dibagikan ${shares}`);
        }
    }
    return parts.join(' • ');
}

/**
 * Media caption: the post's own text first, then the info line.
 * The info line is always kept; when the whole caption would exceed
 * the limit, the text is cut with an ellipsis. Without text, only
 * the info line remains.
 *
 * @param {object} result - Facebook data from the scraper.
 * @returns {string|undefined} The caption, or undefined when empty.
 */
function buildMediaCaption(result) {
    const infoLine = buildInfoLine(result);
    const text = result?.caption;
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
 * @param {object} result - Facebook data from the scraper.
 * @returns {string|undefined} The text, or undefined when empty.
 */
function buildTextCaption(result) {
    const infoLine = buildInfoLine(result);
    const text = result?.caption;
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
 * Video versions, best first: HD before SD, then higher bitrate.
 *
 * @param {object[]} videos - Video entries from the scraper.
 * @returns {object[]} Versions, best first.
 */
function sortVideos(videos) {
    const rank = (video) => (video?.quality === 'hd' ? 0 : video?.quality === 'sd' ? 1 : 2);
    return [...videos].sort((a, b) => rank(a) - rank(b) || (b.bitrate ?? 0) - (a.bitrate ?? 0));
}

/**
 * Download the first reachable video version, best first.
 * Throws the last error when every version fails.
 *
 * @param {object[]} videos - Video entries from the scraper.
 * @param {string} userAgent - User-Agent header to send.
 * @returns {Promise<Buffer>} The video bytes.
 */
async function downloadFirstVideo(videos, userAgent) {
    let lastError;
    for (const video of sortVideos(videos)) {
        try {
            return await fetchBytes(video.url, userAgent);
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError ?? new Error('video tidak bisa diunduh');
}

async function runChecked(m, url) {
    const { fetchFacebookData, CRAWLER_UA, BROWSER_UA } = await loadScraper('facebook');
    const result = await fetchFacebookData(url);
    if (!result.ok) {
        if (result.gate === 'login') {
            await m.reply('Konten ini memerlukan login Facebook, tidak bisa diunduh.');
        } else {
            await m.reply(`Gagal mengunduh: ${result.error ?? 'terjadi kesalahan.'}`);
        }
        return;
    }
    const images = result.media?.images ?? [];
    const videos = result.media?.videos ?? [];
    if (videos.length > 0) {
        const bytes = await downloadFirstVideo(videos, BROWSER_UA);
        await m.reply({ video: bytes, caption: buildMediaCaption(result) });
        await sendAudio(m, bytes);
        return;
    }
    if (images.length > 0) {
        const photos = [];
        for (const image of images) {
            try {
                const host = new URL(image.url).hostname;
                const userAgent = host.includes('lookaside') ? CRAWLER_UA : BROWSER_UA;
                const bytes = await fetchBytes(image.url, userAgent);
                if (!isImageBytes(bytes)) {
                    throw new Error('unduhan gambar bukan file gambar');
                }
                photos.push(bytes);
            } catch {
                // One failed photo must not stop the rest.
            }
        }
        if (photos.length === 0) {
            await m.reply('Gagal mengunduh: medianya tidak bisa diambil dari situs.');
            return;
        }
        if (photos.length === 1) {
            await m.reply({ image: photos[0], caption: buildMediaCaption(result) });
            return;
        }
        let sent = 0;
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
        if (sent === 0) {
            await m.reply('Gagal mengunduh: medianya tidak bisa diambil dari situs.');
            return;
        }
        const textCaption = buildTextCaption(result);
        if (textCaption) {
            await m.reply(textCaption);
        }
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
    name: 'facebook',
    aliases: ['fb'],
    description: 'Unduh reel atau postingan Facebook, plus versi audio untuk reel.',
    category: 'downloader',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, { text = '' } = {}) {
        const url = findPostUrl(text) ?? findPostUrl(m.quoted?.text ?? '');
        if (!url) {
            await m.reply('Kirim .facebook <link Facebook>, atau reply pesan berisi link Facebook dengan .facebook.');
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
