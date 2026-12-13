import { loadScraper } from '../../scrapers/index.js';
import {
    buildMediaCaption,
    convertToMp3,
    fetchBytes,
    findUrl,
    sendAlbum,
    setProcessing,
} from '../../lib/media-helpers.js';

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
