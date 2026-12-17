/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { fetchBytes, setProcessing } from '../../lib/media-helpers.js';
import { loadScraper } from '../../scrapers/index.js';

const SEARCH_LIMIT = 10;

export default {
    name: 'bilibili',
    aliases: ['bili'],
    description: 'Download, search, and stalk Bilibili',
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
        const [subcommand, ...rest] = text.split(/\s+/);
        const argument = rest.join(' ').trim();
        if (!text) {
            await m.reply([
                'Cara pakai .bilibili:',
                '.bili <link video / BV id> — download video',
                '.bili search <kata kunci> — cari video',
                '.bili stalk <mid / link profil> — profil user',
            ].join('\n'));
            return;
        }
        await setProcessing(m, true);
        try {
            const bilibili = await loadScraper('bilibili');
            if (subcommand === 'search') {
                const videos = await bilibili.searchVideos(argument, { limit: SEARCH_LIMIT });
                if (videos.length === 0) {
                    await m.reply(`Tidak ada video untuk "${argument}".`);
                    return;
                }
                const lines = videos.map((video, index) =>
                    `${index + 1}. ${video.title} — ${video.author} (${video.duration})\n    ${video.url}`);
                await m.reply(`Hasil Bilibili untuk "${argument}":\n\n${lines.join('\n')}`);
                return;
            }
            if (subcommand === 'stalk') {
                const user = await bilibili.getUser(argument);
                const lines = [
                    `${user.name} (level ${user.level ?? '-'})`,
                    user.sign,
                    `${user.followerCount.toLocaleString('id-ID')} pengikut • ${user.followingCount.toLocaleString('id-ID')} mengikuti • ${user.archiveCount.toLocaleString('id-ID')} video`,
                    user.url,
                ].filter(Boolean);
                if (user.avatar) {
                    const bytes = await fetchBytes(user.avatar, { maxBytes: 25 * 1024 * 1024 }).catch(() => null);
                    if (bytes) {
                        await m.reply({ image: bytes, caption: lines.join('\n').slice(0, 1000) });
                        return;
                    }
                }
                await m.reply(lines.join('\n'));
                return;
            }
            const bvid = bilibili.parseBvid(text) ?? bilibili.parseBvid(m.quoted?.text ?? '');
            if (!bvid) {
                await m.reply('Kirim .bili bersama link video atau BV id. Ketik .bili untuk cara pakai.');
                return;
            }
            const video = await bilibili.getVideo(bvid);
            const play = await bilibili.getPlayUrl(video);
            if (play.size > 100 * 1024 * 1024) {
                await m.reply('Video terlalu besar untuk dikirim, maksimal 100 MB.');
                return;
            }
            const bytes = await fetchBytes(play.url, {
                maxBytes: 100 * 1024 * 1024,
                headers: { referer: 'https://www.bilibili.com/' },
            });
            const caption = `${video.title} — ${video.author}\n${video.url}`;
            await m.reply({ video: bytes, mimetype: 'video/mp4', caption: caption.slice(0, 1000) });
        } catch (error) {
            await m.reply(`Gagal mengakses Bilibili: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
