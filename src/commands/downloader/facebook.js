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
    sendAlbum,
    sendAudioVersion,
    setProcessing,
} from '../../lib/media-helpers.js';

const POST_URL_PATTERN = /https?:\/\/(?:www\.|m\.|web\.)?facebook\.com\/[^\s]+/i;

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
            return await fetchBytes(video.url, { userAgent });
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
        await m.reply({ video: bytes, caption: buildMediaCaption(result?.caption, buildInfoLine(result)) });
        await sendAudioVersion(m, bytes);
        return;
    }
    if (images.length > 0) {
        const photos = [];
        for (const image of images) {
            try {
                const host = new URL(image.url).hostname;
                const userAgent = host.includes('lookaside') ? CRAWLER_UA : BROWSER_UA;
                const bytes = await fetchBytes(image.url, { userAgent });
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
            await m.reply({ image: photos[0], caption: buildMediaCaption(result?.caption, buildInfoLine(result)) });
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
        const textCaption = buildTextCaption(result?.caption, buildInfoLine(result));
        if (textCaption) {
            await m.reply(textCaption);
        }
        return;
    }
    const textCaption = buildTextCaption(result?.caption, buildInfoLine(result));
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
        const url = findUrl(text, POST_URL_PATTERN) ?? findUrl(m.quoted?.text ?? '', POST_URL_PATTERN);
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
