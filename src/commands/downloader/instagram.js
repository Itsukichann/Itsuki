/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { loadScraper } from '../../scrapers/index.js';
import {
    buildMediaCaption,
    buildTextCaption,
    fetchBytes,
    findUrl,
    formatCount,
    formatPostedDate,
    sendAlbum,
    sendAudioVersion,
    setProcessing,
} from '../../lib/media-helpers.js';

const INSTAGRAM_URL_PATTERN = /https?:\/\/(?:www\.)?instagram\.com\/[^\s]+/i;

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
    const date = formatPostedDate(result?.postedDate);
    if (date) {
        parts.push(date);
    }
    return parts.join(' • ');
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
        const textCaption = buildTextCaption(result?.caption, buildInfoLine(result));
        if (textCaption) {
            await m.reply(textCaption);
        }
        return;
    }
    if (videos.length > 0) {
        const bytes = await downloadFirstVersion(groupVideoVersions(videos)[0]);
        await m.reply({ video: bytes, caption: buildMediaCaption(result?.caption, buildInfoLine(result)) });
        await sendAudioVersion(m, bytes);
        return;
    }
    if (images.length === 1) {
        const bytes = await fetchBytes(images[0].url);
        await m.reply({ image: bytes, caption: buildMediaCaption(result?.caption, buildInfoLine(result)) });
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
        const url = findUrl(text, INSTAGRAM_URL_PATTERN) ?? findUrl(m.quoted?.text ?? '', INSTAGRAM_URL_PATTERN);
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
