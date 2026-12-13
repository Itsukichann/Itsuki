import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadScraper } from '../../scrapers/index.js';

const FFMPEG_TIMEOUT_MS = 60_000;
const FFMPEG_MAX_BUFFER = 10 * 1024 * 1024;
const TIKTOK_URL_PATTERN = /https?:\/\/(?:vt\.tiktok\.com|(?:www\.)?tiktok\.com)\/[^\s]+/i;
const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

/**
 * Find the first TikTok link in a text, tolerating trailing punctuation
 * from chat formatting.
 *
 * @param {string} [text] - Text to search.
 * @returns {string|null} The link, or null when none is found.
 */
function findTikTokUrl(text) {
    const match = (text ?? '').match(TIKTOK_URL_PATTERN);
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
    const inputPath = join(tmpdir(), `itsuki-tiktok-${id}`);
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
 * Resolve the audio version: the site's MP3 link first, then an ffmpeg
 * conversion of video bytes that were already downloaded. Null when
 * neither source produces audio.
 *
 * @param {string|null|undefined} audioUrl - MP3 link from the result page.
 * @param {Buffer|null} [fallbackBytes] - Video bytes already downloaded.
 * @returns {Promise<Buffer|null>} MP3 bytes, or null.
 */
async function resolveAudio(audioUrl, fallbackBytes = null) {
    if (audioUrl) {
        try {
            return await fetchBytes(audioUrl);
        } catch {
            // Fall through to the conversion below.
        }
    }
    if (fallbackBytes) {
        try {
            return await convertToMp3(fallbackBytes);
        } catch {
            // Reported by the caller.
        }
    }
    return null;
}

/**
 * Send the audio version after the main media, or a short note when
 * no audio could be produced.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {string|null|undefined} audioUrl - MP3 link from the result page.
 * @param {Buffer|null} fallbackBytes - Video bytes already downloaded.
 */
async function sendAudio(m, audioUrl, fallbackBytes) {
    const audio = await resolveAudio(audioUrl, fallbackBytes);
    if (audio) {
        // Baileys defaults an audio message without mimetype to opus,
        // which WhatsApp renders as a voice note; audio/mp4 keeps it
        // a regular audio file.
        await m.reply({ audio, mimetype: 'audio/mp4' });
    } else {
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
 * Caption from the result details: handle or author, plus the duration
 * for videos or the photo count for slides. Empty when nothing is known.
 *
 * @param {{author:string|null, handle:string|null, duration:string|null}} details - Parsed result details.
 * @param {string|null} [extra] - Extra caption part, such as the photo count.
 * @returns {string|undefined} The caption, or undefined when empty.
 */
function buildCaption(details, extra = null) {
    const parts = [];
    if (details?.handle || details?.author) {
        parts.push(details.handle ?? details.author);
    }
    if (details?.duration) {
        parts.push(`Durasi ${details.duration}`);
    }
    if (extra) {
        parts.push(extra);
    }
    return parts.length > 0 ? parts.join(' • ') : undefined;
}

const MAX_VIDEO_CAPTION = 1000;

/**
 * Video caption: the post's own caption text first, then an info line
 * with handle, duration, and stats. The info line is always kept; when
 * the whole caption would exceed the limit, the caption text is cut
 * with an ellipsis. Without caption text, only the info line remains.
 *
 * @param {{author:string|null, handle:string|null, duration:string|null, caption:string|null, stats:{likes:string|null, comments:string|null, shares:string|null}}} details - Parsed result details.
 * @returns {string|undefined} The caption, or undefined when empty.
 */
function buildVideoCaption(details) {
    const infoParts = [];
    if (details?.handle || details?.author) {
        infoParts.push(details.handle ?? details.author);
    }
    if (details?.duration) {
        infoParts.push(`Durasi ${details.duration}`);
    }
    const stats = details?.stats;
    if (stats?.likes) {
        infoParts.push(`Suka ${stats.likes}`);
    }
    if (stats?.comments) {
        infoParts.push(`Komentar ${stats.comments}`);
    }
    if (stats?.shares) {
        infoParts.push(`Dibagikan ${stats.shares}`);
    }
    const infoLine = infoParts.join(' • ');
    const text = details?.caption;
    if (!text) {
        return infoLine === '' ? undefined : infoLine;
    }
    if (infoLine === '') {
        return text.length > MAX_VIDEO_CAPTION ? `${text.slice(0, MAX_VIDEO_CAPTION - 1)}…` : text;
    }
    const full = `${text}\n\n${infoLine}`;
    if (full.length <= MAX_VIDEO_CAPTION) {
        return full;
    }
    const room = MAX_VIDEO_CAPTION - infoLine.length - 3;
    if (room <= 0) {
        return infoLine;
    }
    return `${text.slice(0, room)}…\n\n${infoLine}`;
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
    const { downloadLinks, slideshowVideo } = await loadScraper('musicaldown');
    const result = await downloadLinks(url);
    if (!result.ok) {
        await m.reply(`Gagal mengunduh: ${result.error ?? 'situs tidak mengembalikan tautan.'}`);
        return;
    }
    if (result.images.length > 0) {
        const photos = [];
        for (const image of result.images) {
            try {
                photos.push(await fetchBytes(image.href));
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
        let slideshowBytes = null;
        if (result.slides) {
            try {
                const rendered = await slideshowVideo(result.slides.payload);
                if (!rendered.ok) {
                    throw new Error('render gagal');
                }
                const bytes = await fetchBytes(rendered.url);
                slideshowBytes = bytes;
                await m.reply({
                    video: bytes,
                    caption: buildCaption(result.details, `${result.images.length} foto`),
                });
                videoSent = true;
            } catch {
                // Reported below when photos were delivered.
            }
        }
        if (sent === 0 && !videoSent) {
            await m.reply('Gagal mengunduh: medianya tidak bisa diambil dari situs.');
            return;
        }
        if (!videoSent) {
            await m.reply('Video slideshow gagal dibuat, tapi fotonya sudah terkirim.');
        }
        await sendAudio(m, result.links.audio, slideshowBytes);
        return;
    }
    const videoUrl = result.links.hd ?? result.links.noWatermark;
    if (!videoUrl) {
        await m.reply('Tidak ada video yang bisa diunduh dari tautan ini.');
        return;
    }
    const bytes = await fetchBytes(videoUrl);
    await m.reply({ video: bytes, caption: buildVideoCaption(result.details) });
    await sendAudio(m, result.links.audio, bytes);
}

export default {
    name: 'tiktok',
    aliases: ['tt', 'ttdl'],
    description: 'Unduh video atau slide TikTok tanpa watermark, plus versi audionya.',
    category: 'downloader',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, { text = '' } = {}) {
        const url = findTikTokUrl(text) ?? findTikTokUrl(m.quoted?.text ?? '');
        if (!url) {
            await m.reply('Kirim .tiktok <link TikTok>, atau reply pesan berisi link TikTok dengan .tiktok.');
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
