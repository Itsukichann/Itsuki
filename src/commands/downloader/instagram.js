import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadScraper } from '../../scrapers/index.js';

const FFMPEG_TIMEOUT_MS = 60_000;
const FFMPEG_MAX_BUFFER = 10 * 1024 * 1024;
const INSTAGRAM_URL_PATTERN = /https?:\/\/(?:www\.)?instagram\.com\/[^\s]+/i;
const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

/**
 * Find the first Instagram link in a text, tolerating trailing
 * punctuation from chat formatting.
 *
 * @param {string} [text] - Text to search.
 * @returns {string|null} The link, or null when none is found.
 */
function findInstagramUrl(text) {
    const match = (text ?? '').match(INSTAGRAM_URL_PATTERN);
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
    const inputPath = join(tmpdir(), `itsuki-instagram-${id}`);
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
 * Send the audio version of a reel, converted from the downloaded
 * video bytes, or a short note when no audio could be produced.
 * Instagram serves no separate audio file for reels.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {Buffer} videoBytes - Reel video bytes already downloaded.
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
 * a label string (such as "40K") as-is, nothing when unknown.
 *
 * @param {number|string|null|undefined} value - Exact count.
 * @param {string|null|undefined} [label] - Rounded label fallback.
 * @returns {string|null} The display text, or null.
 */
function formatCount(value, label = null) {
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
 * Format an ISO date (YYYY-MM-DD) as an Indonesian short date.
 * Anything else is returned as-is.
 *
 * @param {string|null|undefined} postedDate - Date string.
 * @returns {string|null} The display date, or null.
 */
function formatDate(postedDate) {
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
 * Info line: handle, exact like/comment counts, and posted date.
 * Empty when nothing is known.
 *
 * @param {object} result - Post data from the scraper.
 * @returns {string} The info line, possibly empty.
 */
function buildInfoLine(result) {
    const parts = [];
    const author = result?.author;
    if (author?.handle) {
        parts.push(`@${author.handle}`);
    } else if (author?.name) {
        parts.push(author.name);
    }
    const counts = result?.counts;
    const likes = formatCount(counts?.likes, counts?.likesLabel);
    if (likes) {
        parts.push(`Suka ${likes}`);
    }
    const comments = formatCount(counts?.comments);
    if (comments) {
        parts.push(`Komentar ${comments}`);
    }
    const date = formatDate(result?.postedDate);
    if (date) {
        parts.push(date);
    }
    return parts.join(' • ');
}

const MAX_MEDIA_CAPTION = 1000;

/**
 * Media caption: the post's own caption text first, then the info
 * line. The info line is always kept; when the whole caption would
 * exceed the limit, the caption text is cut with an ellipsis.
 * Without caption text, only the info line remains.
 *
 * @param {object} result - Post data from the scraper.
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
 * Caption text for the message that follows a carousel album. A text
 * message carries no media-caption limit, so the full caption text
 * is kept.
 *
 * @param {object} result - Post data from the scraper.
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
 * Pixel count of a video version; versions without dimensions sort last.
 *
 * @param {object} video - Video version from the scraper.
 * @returns {number} Pixel count, or 0 when unknown.
 */
function videoPixels(video) {
    const width = video?.width;
    const height = video?.height;
    return typeof width === 'number' && typeof height === 'number' ? width * height : 0;
}

/**
 * Group video versions by slide, largest version first in each group.
 * Carousel children share an index; a reel has none. Grouping keeps a
 * slide from being sent once per version, and trying the largest
 * first keeps the sent video at the best available resolution.
 *
 * @param {object[]} videos - Video versions from the scraper.
 * @returns {object[][]} Version groups, best first.
 */
function groupVideoVersions(videos) {
    const groups = new Map();
    for (const video of videos) {
        const key = video?.index ?? 'single';
        if (!groups.has(key)) {
            groups.set(key, []);
        }
        groups.get(key).push(video);
    }
    return [...groups.values()].map((versions) =>
        versions.sort((a, b) => videoPixels(b) - videoPixels(a)));
}

/**
 * Download the first reachable version, best resolution first.
 * Throws the last error when every version fails.
 *
 * @param {object[]} versions - Video versions, best first.
 * @returns {Promise<Buffer>} The video bytes.
 */
async function downloadFirstVersion(versions) {
    let lastError;
    for (const version of versions) {
        try {
            return await fetchBytes(version.url);
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError;
}

/**
 * Send photos as one album: an album container first, then each photo
 * associated with it. Returns the number of photos sent. A single
 * photo is sent directly; an album of one is pointless. Throws when
 * the container itself cannot be sent, so the caller can fall back to
 * individual sends.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {Buffer[]} photos - Photo bytes in slide order.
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

async function runChecked(m, url) {
    const { normalizeInstagramUrl, fetchPostData } = await loadScraper('instagram');
    const norm = normalizeInstagramUrl(url);
    if (!norm.ok) {
        await m.reply(`Gagal mengunduh: ${norm.error ?? 'tautan Instagram tidak dikenali.'}`);
        return;
    }
    if (norm.type === 'story') {
        await m.reply('Story Instagram tidak bisa diunduh tanpa login.');
        return;
    }
    const result = await fetchPostData(url);
    if (!result.ok) {
        await m.reply(`Gagal mengunduh: ${result.error ?? 'Instagram tidak mengembalikan data untuk tautan ini.'}`);
        return;
    }
    const images = result.media?.images ?? [];
    const videos = result.media?.videos ?? [];
    const isCarousel = images.length > 1 || videos.some((video) => video.role === 'slide');
    if (isCarousel) {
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
        for (const versions of groupVideoVersions(videos)) {
            try {
                const bytes = await downloadFirstVersion(versions);
                await m.reply({ video: bytes });
                videoSent = true;
            } catch {
                // One failed video slide must not stop the rest.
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
    if (videos.length > 0) {
        const bytes = await downloadFirstVersion(groupVideoVersions(videos)[0]);
        await m.reply({ video: bytes, caption: buildMediaCaption(result) });
        await sendAudio(m, bytes);
        return;
    }
    if (images.length === 1) {
        const bytes = await fetchBytes(images[0].url);
        await m.reply({ image: bytes, caption: buildMediaCaption(result) });
        return;
    }
    await m.reply('Gagal mengunduh: medianya tidak bisa diambil dari situs.');
}

export default {
    name: 'instagram',
    aliases: ['ig'],
    description: 'Unduh foto, carousel, atau reel Instagram, plus versi audio untuk reel.',
    category: 'downloader',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, { text = '' } = {}) {
        const url = findInstagramUrl(text) ?? findInstagramUrl(m.quoted?.text ?? '');
        if (!url) {
            await m.reply('Kirim .instagram <link Instagram>, atau reply pesan berisi link Instagram dengan .instagram.');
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
