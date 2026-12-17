/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { loadScraper } from '../../scrapers/index.js';
import {
    buildMediaCaption,
    fetchBytes,
    findUrl,
    formatCount,
    formatDateWib,
    sendAlbum,
    sendAudioVersion,
    setProcessing,
} from '../../lib/media-helpers.js';

const POST_URL_PATTERN = /https?:\/\/(?:www\.)?threads\.(?:com|net)\/[^\s]+/i;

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
    const date = formatDateWib(result?.takenAt);
    if (date) {
        parts.push(date);
    }
    return parts.join(' • ');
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
        await m.reply({ video: bytes, caption: buildMediaCaption(result?.caption, buildInfoLine(result)) });
        await sendAudioVersion(m, bytes);
        return;
    }

    if (videoGroups.size === 0 && photoGroups.size === 1) {
        const bytes = await downloadFirst([...photoGroups.values()][0]);
        await m.reply({ image: bytes, caption: buildMediaCaption(result?.caption, buildInfoLine(result)) });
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
    category: 'social',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, { text = '' } = {}) {
        if (/^stalk\s+/i.test(text.trim())) {
            await setProcessing(m, true);
            try {
                const { getThreadsProfile } = await loadScraper('threads');
                const profile = await getThreadsProfile(text.trim().replace(/^stalk\s+/i, ''));
                const lines = [profile.title, profile.description, profile.url].filter(Boolean);
                if (profile.avatar) {
                    const bytes = await fetchBytes(profile.avatar, { maxBytes: 25 * 1024 * 1024 }).catch(() => null);
                    if (bytes) {
                        await m.reply({ image: bytes, caption: lines.join('\n').slice(0, 1000) });
                        return;
                    }
                }
                await m.reply(lines.join('\n'));
            } catch (error) {
                await m.reply(`Gagal mengakses Threads: ${error?.message ?? 'terjadi kesalahan.'}`);
            } finally {
                await setProcessing(m, false);
            }
            return;
        }
        const url = findUrl(text, POST_URL_PATTERN) ?? findUrl(m.quoted?.text ?? '', POST_URL_PATTERN);
        if (!url) {
            await m.reply('Kirim .threads <link Threads> untuk download, atau .threads stalk <username / link profil> untuk profil user.');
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
