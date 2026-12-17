/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { isBlockedQuery } from '../../lib/content-guard.js';
import { fetchBytes, findUrl, makeThumbnail, setProcessing } from '../../lib/media-helpers.js';
import { loadScraper } from '../../scrapers/index.js';

const R34_URL_PATTERN = /https?:\/\/(?:www\.)?rule34video\.com\/video\/[^\s]+/i;
const SEARCH_LIMIT = 10;

export default {
    name: 'rule34video',
    aliases: ['r34v'],
    description: 'Search and download Rule34Video (18+)',
    category: 'social',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {string} [runtime.text] - Command text after the command name.
     */
    async run(m, runtime) {
        const text = (runtime?.text ?? '').trim();
        const url = findUrl(text, R34_URL_PATTERN) ?? findUrl(m.quoted?.text ?? '', R34_URL_PATTERN);
        const [subcommand, ...rest] = text.split(/\s+/);
        const argument = rest.join(' ').trim();
        if (!text && !url) {
            await m.reply([
                'Cara pakai .rule34video (18+):',
                '.r34v <link video> — download video',
                '.r34v search <kata kunci> — cari video',
                '.r34v tag <tag> — video per tag',
                '.r34v stalk <username / member id / link> — video member/model',
            ].join('\n'));
            return;
        }
        await setProcessing(m, true);
        try {
            const rule34video = await loadScraper('rule34video');
            if (subcommand === 'search') {
                if (isBlockedQuery(argument)) {
                    await m.reply('Kata kunci itu diblokir untuk pencarian 18+.');
                    return;
                }
                const videos = await rule34video.searchVideos(argument, { limit: SEARCH_LIMIT });
                if (videos.length === 0) {
                    await m.reply(`Tidak ada video untuk "${argument}".`);
                    return;
                }
                const lines = videos.map((video, index) =>
                    `${index + 1}. ${video.title} (${video.duration})\n    ${video.url}`);
                await m.reply(`Hasil Rule34Video untuk "${argument}":\n\n${lines.join('\n')}`);
                return;
            }
            if (subcommand === 'tag') {
                if (isBlockedQuery(argument)) {
                    await m.reply('Kata kunci itu diblokir untuk pencarian 18+.');
                    return;
                }
                const videos = await rule34video.searchCategory(argument, { limit: SEARCH_LIMIT });
                if (videos.length === 0) {
                    await m.reply(`Tidak ada video tag "${argument}".`);
                    return;
                }
                const lines = videos.map((video, index) =>
                    `${index + 1}. ${video.title} (${video.duration})\n    ${video.url}`);
                await m.reply(`Tag Rule34Video "${argument}":\n\n${lines.join('\n')}`);
                return;
            }
            if (subcommand === 'stalk') {
                const member = await rule34video.getMemberVideos(argument, { limit: SEARCH_LIMIT });
                if (member.videos.length === 0) {
                    await m.reply(`${member.id} tidak punya video publik.`);
                    return;
                }
                const lines = member.videos.map((video, index) =>
                    `${index + 1}. ${video.title} (${video.duration})\n    ${video.url}`);
                const caption = `${member.title}\n${member.url}\n\n${lines.join('\n')}`;
                if (member.avatar) {
                    const bytes = await fetchBytes(member.avatar, { maxBytes: 25 * 1024 * 1024 }).catch(() => null);
                    if (bytes) {
                        await m.reply({ image: bytes, caption: caption.slice(0, 1000) });
                        return;
                    }
                }
                await m.reply(caption);
                return;
            }
            if (!url) {
                await m.reply('Kirim .r34v bersama link video. Ketik .r34v untuk cara pakai.');
                return;
            }
            if (isBlockedQuery(url)) {
                await m.reply('Video 18+ itu diblokir.');
                return;
            }
            const video = await rule34video.getVideo(url);
            if (isBlockedQuery(video.title)) {
                await m.reply('Video 18+ itu diblokir.');
                return;
            }
            const bytes = await fetchBytes(video.best.url, {
                maxBytes: 1024 * 1024 * 1024,
                headers: { referer: 'https://rule34video.com/' },
            });
            const thumbnailBytes = video.thumbnail
                ? await fetchBytes(video.thumbnail, { maxBytes: 25 * 1024 * 1024 }).catch(() => null)
                : null;
            const thumbnail = thumbnailBytes ? await makeThumbnail(thumbnailBytes, 480) : undefined;
            await m.reply({
                document: bytes,
                mimetype: 'video/mp4',
                fileName: `${video.title}.mp4`,
                jpegThumbnail: thumbnail,
                caption: `${video.title} (${video.best.quality}p)\n${video.url}`.slice(0, 1000),
            });
        } catch (error) {
            await m.reply(`Gagal mengakses Rule34Video: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
