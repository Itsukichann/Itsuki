import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadScraper } from '../../scrapers/index.js';

const FFMPEG_TIMEOUT_MS = 60_000;
const FFMPEG_MAX_BUFFER = 10 * 1024 * 1024;
const POST_URL_PATTERN = /https?:\/\/(?:www\.)?threads\.(?:com|net)\/[^\s]+/i;
const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const MAX_MEDIA_CAPTION = 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

/**
 * Find the first Threads link in a text, tolerating trailing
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
    const inputPath = join(tmpdir(), `itsuki-threads-${id}`);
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
 * Threads serves no separate audio file.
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
 * Format an exact count with dot grouping, or nothing when unknown.
 *
 * @param {number|null|undefined} value - Exact count.
 * @returns {string|null} The display text, or null.
 */
function formatCount(value) {
    if (typeof value !== 'number') {
        return null;
    }
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Posted date in WIB as `D Mon YYYY`, or null when unknown.
 *
 * @param {number|null|undefined} takenAt - Unix seconds.
 * @returns {string|null} The display date, or null.
 */
function formatDate(takenAt) {
    if (typeof takenAt !== 'number') {
        return null;
    }
    const date = new Date((takenAt + 7 * 3600) * 1000);
    return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/**
 * Info line: author handle, exact counts, and posted date.
 *
 * @param {object} result - Threads data from the scraper.
 * @returns {string} The info line, possibly empty.
 */
function buildInfoLine(result) {
    const parts = [];
    if (result?.author?.username) {
        parts.push(`@${result.author.username}`);
    }
    const likes = formatCount(result?.counts?.likes);
    if (likes) {
        parts.push(`Suka ${likes}`);
    }
    const replies = formatCount(result?.counts?.replies);
    if (replies) {
        parts.push(`Balasan ${replies}`);
    }
    const date = formatDate(result?.takenAt);
    if (date) {
        parts.push(date);
    }
    return parts.join(' • ');
}

/**
 * Media caption: the post's own text first, then the info line.
 * The info line is always kept; when the whole caption would exceed
 * the limit, the text is cut with an ellipsis. Without text, only
 * the info line remains.
 *
 * @param {object} result - Threads data from the scraper.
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
 * Caption text for a plain message: full post text, link preview
 * when the post carries one, then the info line. A text message
 * carries no media-caption limit, so nothing is cut.
 *
 * @param {object} result - Threads data from the scraper.
 * @returns {string|undefined} The text, or undefined when empty.
 */
function buildTextCaption(result) {
    const parts = [];
    if (result?.caption) {
        parts.push(result.caption);
    }
    const preview = result?.linkPreview;
    if (preview?.url && !(result?.caption ?? '').includes(preview.url)) {
        parts.push(preview.title ? `${preview.title}\n${preview.url}` : preview.url);
    }
    const infoLine = buildInfoLine(result);
    if (infoLine) {
        parts.push(infoLine);
    }
    return parts.length === 0 ? undefined : parts.join('\n\n');
}

/**
 * Group media entries by slide index, keeping post order. Entries
 * arrive largest first within a slide.
 *
 * @param {object[]} entries - Image or video entries.
 * @returns {Map<number, object[]>} Entries per slide index.
 */
function groupByIndex(entries) {
    const groups = new Map();
    for (const entry of entries) {
        const index = entry.index ?? 0;
        if (!groups.has(index)) {
            groups.set(index, []);
        }
        groups.get(index).push(entry);
    }
    return new Map([...groups.entries()].sort((a, b) => a[0] - b[0]));
}

/**
 * Download the first reachable entry of a slide, largest first.
 * Throws the last error when every version fails.
 *
 * @param {object[]} entries - Versions of one slide, largest first.
 * @returns {Promise<Buffer>} The file bytes.
 */
async function downloadFirst(entries) {
    let lastError;
    for (const entry of entries) {
        try {
            return await fetchBytes(entry.url);
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError ?? new Error('media tidak bisa diunduh');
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

async function runChecked(m, url) {
    const { fetchPostData } = await loadScraper('threads');
    const result = await fetchPostData(url);
    if (!result.ok) {
        await m.reply(`Gagal mengunduh: ${result.error ?? 'terjadi kesalahan.'}`);
        return;
    }
    const photoGroups = groupByIndex(
        (result.media?.images ?? []).filter((image) => image.role !== 'poster'),
    );
    const videoGroups = groupByIndex(result.media?.videos ?? []);

    if (photoGroups.size === 0 && videoGroups.size === 0) {
        const textCaption = buildTextCaption(result);
        if (textCaption) {
            await m.reply(textCaption);
        } else {
            await m.reply('Gagal mengunduh: medianya tidak bisa diambil dari situs.');
        }
        return;
    }

    if (photoGroups.size === 0 && videoGroups.size === 1) {
        const bytes = await downloadFirst([...videoGroups.values()][0]);
        await m.reply({ video: bytes, caption: buildMediaCaption(result) });
        await sendAudio(m, bytes);
        return;
    }

    if (videoGroups.size === 0 && photoGroups.size === 1) {
        const bytes = await downloadFirst([...photoGroups.values()][0]);
        await m.reply({ image: bytes, caption: buildMediaCaption(result) });
        return;
    }

    const photos = [];
    for (const entries of photoGroups.values()) {
        try {
            photos.push(await downloadFirst(entries));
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
    for (const entries of videoGroups.values()) {
        try {
            const bytes = await downloadFirst(entries);
            await m.reply({ video: bytes });
            sent++;
        } catch {
            // One failed video must not stop the rest.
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
}

export default {
    name: 'threads',
    aliases: ['th'],
    description: 'Unduh foto, carousel, atau video Threads, plus versi audio untuk video.',
    category: 'downloader',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, { text = '' } = {}) {
        const url = findPostUrl(text) ?? findPostUrl(m.quoted?.text ?? '');
        if (!url) {
            await m.reply('Kirim .threads <link Threads>, atau reply pesan berisi link Threads dengan .threads.');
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
