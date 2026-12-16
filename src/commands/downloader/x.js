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
    buildTextCaption,
    fetchBytes,
    findUrl,
    formatCount,
    formatDateWib,
    runFfmpeg,
    sendAlbum,
    sendAudioVersion,
    setProcessing,
} from '../../lib/media-helpers.js';

const STATUS_URL_PATTERN = /https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\/[^\s]+/i;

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
    const date = formatDateWib(result?.createdAt);
    if (date) {
        parts.push(date);
    }
    return parts.join(' • ');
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
        const textCaption = buildTextCaption(result?.text, buildInfoLine(result));
        if (textCaption) {
            await m.reply(textCaption);
        }
        return;
    }
    // Animated GIFs are re-encoded before sending: X's GIF transcodes
    // are rejected by WhatsApp's player although they decode cleanly.
    if (videos.length > 0) {
        let sent = 0;
        for (const video of videos) {
            try {
                const bytes = await prepareVideoBytes(video, await downloadBestVideo(video));
                await m.reply({
                    video: bytes,
                    caption: sent === 0
                        ? buildMediaCaption(result?.text, buildInfoLine(result))
                        : undefined,
                    gifPlayback: video.type === 'animated_gif',
                });
                sent++;
                if (videos.length === 1 && video.type !== 'animated_gif') {
                    await sendAudioVersion(m, bytes);
                }
            } catch {
                // One failed video must not stop the rest.
            }
        }
        if (sent === 0) {
            await m.reply('Gagal mengunduh: medianya tidak bisa diambil dari situs.');
        }
        return;
    }
    if (images.length === 1) {
        const bytes = await fetchBytes(images[0].url);
        await m.reply({ image: bytes, caption: buildMediaCaption(result?.text, buildInfoLine(result)) });
        return;
    }
    const textCaption = buildTextCaption(result?.text, buildInfoLine(result));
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
        const url = findUrl(text, STATUS_URL_PATTERN) ?? findUrl(m.quoted?.text ?? '', STATUS_URL_PATTERN);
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
