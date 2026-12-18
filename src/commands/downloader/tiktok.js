/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { loadScraper } from '../../scrapers/index.js';
import {
    buildMediaCaption,
    convertToMp3,
    fetchBytes,
    findUrl,
    sendAlbum,
    setProcessing,
} from '../../lib/media-helpers.js';
import { buildMotionParts, sendMotionAlbum, sendMotionPhoto } from '../../lib/motion-photo.js';

const TIKTOK_URL_PATTERN = /https?:\/\/(?:vt\.tiktok\.com|(?:www\.)?tiktok\.com)\/[^\s]+/i;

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
async function sendAudio(m, audioUrl, fallbackBytes, prefetched = undefined) {
    const audio = prefetched !== undefined ? prefetched ?? await resolveAudio(null, fallbackBytes) : await resolveAudio(audioUrl, fallbackBytes);
    if (audio) {
        // The bytes are MP3 (site link or ffmpeg conversion), so the
        // label must be audio/mpeg; audio/mp4 makes WhatsApp fail to
        // load the file.
        await m.reply({ audio, mimetype: 'audio/mpeg' });
    } else {
        await m.reply('Versi audionya gagal dibuat.');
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
    return buildMediaCaption(details?.caption, infoParts.join(' • '));
}


/**
 * Build a slideshow from the downloaded photos and the post audio:
 * the render service output stutters in WhatsApp's player.
 *
 * @param {Buffer[]} photos - Photo bytes in post order.
 * @param {Buffer} audio - Audio bytes.
 * @param {number} secondsPerPhoto - Display time per photo.
 * @returns {Promise<Buffer>} MP4 bytes.
 */
async function buildSlideshow(photos, audio, secondsPerPhoto) {
    const dir = await mkdtemp(join(tmpdir(), 'itsuki-slideshow-'));
    try {
        for (const [index, photo] of photos.entries()) {
            await writeFile(join(dir, `photo-${index}.jpg`), photo);
        }
        const audioFile = join(dir, 'audio.mp3');
        const output = join(dir, 'out.mp4');
        await writeFile(audioFile, audio);
        await promisify(execFile)('ffmpeg', [
            '-y', '-framerate', `1/${secondsPerPhoto}`, '-i', join(dir, 'photo-%d.jpg'), '-i', audioFile,
            '-vf', 'scale=720:720:force_original_aspect_ratio=decrease,pad=720:720:(ow-iw)/2:(oh-ih)/2,format=yuv420p',
            '-r', '10', '-vsync', 'cfr',
            '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '32',
            '-g', '20', '-bf', '0', '-threads', '1',
            '-c:a', 'aac', '-shortest', '-movflags', '+faststart',
            output,
        ], { timeout: 300_000 });
        return await readFile(output);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

async function runChecked(m, url) {
    const { downloadLinks } = await loadScraper('musicaldown');
    const result = await downloadLinks(url);
    if (!result.ok) {
        await m.reply(`Gagal mengunduh: ${result.error ?? 'situs tidak mengembalikan tautan.'}`);
        return;
    }
    if (result.images.length > 0) {
        const audioPromise = result.links.audio
            ? fetchBytes(result.links.audio).catch(() => null)
            : Promise.resolve(null);
        const [fetched, liveClips] = await Promise.all([
            Promise.all(result.images.map(async (image) => {
                try {
                    return await fetchBytes(image.href);
                } catch {
                    return null;
                }
            })),
            loadScraper('tikwm')
                .then(({ liveImages }) => liveImages(url))
                .catch(() => []),
        ]);
        const photos = fetched;
        let sent = 0;
        let videoSent = false;
        let motionParentSent = false;
        let motionFailed = false;
        let slideshowBytes = null;
        const canMotion = liveClips.length > 0
            && !m.chat.endsWith('@newsletter') && !m.chat.endsWith('@broadcast');
        if (canMotion) {
            const builtClips = await Promise.all(liveClips.map(async (clipUrl, clipIndex) => {
                try {
                    const clipBytes = await fetchBytes(clipUrl);
                    const built = await buildMotionParts(clipBytes, { needFrame: !photos[clipIndex] }).catch(() => null);
                    return built === null ? null : { built };
                } catch {
                    return null;
                }
            }));
            const items = [];
            const count = Math.max(photos.length, builtClips.length);
            for (let index = 0; index < count; index++) {
                const entry = builtClips[index];
                if (entry) {
                    items.push({
                        frame: photos[index] ?? entry.built.frame,
                        child: entry.built.child,
                        offsetMs: entry.built.offsetMs,
                        seconds: entry.built.seconds,
                        width: entry.built.width,
                        height: entry.built.height,
                    });
                } else if (photos[index]) {
                    items.push({ image: photos[index] });
                }
            }
            if (items.length === 1 && !items[0].image) {
                try {
                    await m.reply({ image: items[0].frame });
                    sent++;
                } catch {
                    // The motion photo below still carries the cover.
                }
                const { motionSent } = await sendMotionPhoto(m, items[0]);
                sent++;
                motionParentSent = true;
                videoSent = motionSent;
                motionFailed = !motionSent;
            } else if (items.length > 0) {
                try {
                    const album = await sendMotionAlbum(m, items);
                    sent = album.sent;
                    motionParentSent = album.sent > 0;
                    videoSent = album.motionSent > 0;
                    motionFailed = album.motionFailed;
                } catch {
                    sent = 0;
                }
            }
            if (sent === 0) {
                for (const item of items) {
                    try {
                        if (item.image) {
                            await m.reply({ image: item.image });
                        } else {
                            const { motionSent } = await sendMotionPhoto(m, item);
                            motionParentSent = true;
                            videoSent = videoSent || motionSent;
                            motionFailed = motionFailed || !motionSent;
                        }
                        sent++;
                    } catch {
                        // One failed item must not stop the rest.
                    }
                }
            }
        } else {
            if (photos.some(Boolean)) {
                try {
                    sent = await sendAlbum(m, photos.filter(Boolean));
                } catch {
                    sent = 0;
                }
                if (sent === 0) {
                    for (const bytes of photos.filter(Boolean)) {
                        try {
                            await m.reply({ image: bytes });
                            sent++;
                        } catch {
                            // One failed photo must not stop the rest.
                        }
                    }
                }
            }
            const slideshowAttempted = Boolean(result.slides && liveClips.length === 0 && photos.some(Boolean));
            if (slideshowAttempted) {
                try {
                    const audio = await audioPromise;
                    if (!audio) {
                        throw new Error('audio tidak ada');
                    }
                    const musicSeconds = result.slides.decoded?.musicd ?? photos.filter(Boolean).length * 3;
                    const bytes = await buildSlideshow(photos.filter(Boolean), audio, Math.max(1, musicSeconds / photos.filter(Boolean).length));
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
            for (const clipUrl of liveClips) {
                try {
                    const clipBytes = await fetchBytes(clipUrl);
                    await m.reply({ video: clipBytes });
                    videoSent = true;
                } catch {
                    // Motion clips are an extra; the photos already landed.
                }
            }
            if (slideshowAttempted && !videoSent && sent > 0) {
                await m.reply('Video slideshow gagal dibuat, tapi fotonya sudah terkirim.');
            }
        }
        if (sent === 0 && !videoSent && !motionParentSent) {
            await m.reply('Gagal mengunduh: medianya tidak bisa diambil dari situs.');
            return;
        }
        if (motionFailed) {
            await m.reply('Foto photolive-nya sudah terkirim, tapi bagian motion-nya gagal terkirim.');
        }
        await sendAudio(m, result.links.audio, slideshowBytes, await audioPromise);
        return;
    }
    const videoUrl = result.links.hd ?? result.links.noWatermark;
    if (!videoUrl) {
        await m.reply('Tidak ada video yang bisa diunduh dari tautan ini.');
        return;
    }
    const audioPromise = result.links.audio
        ? fetchBytes(result.links.audio).catch(() => null)
        : Promise.resolve(null);
    const bytes = await fetchBytes(videoUrl);
    await m.reply({ video: bytes, caption: buildVideoCaption(result.details) });
    await sendAudio(m, result.links.audio, bytes, await audioPromise);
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
        const url = findUrl(text, TIKTOK_URL_PATTERN) ?? findUrl(m.quoted?.text ?? '', TIKTOK_URL_PATTERN);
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
