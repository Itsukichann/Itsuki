/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { isBlockedQuery } from '../../lib/content-guard.js';
import { fetchBytes, findUrl, sendAlbum, setProcessing } from '../../lib/media-helpers.js';
import { loadScraper } from '../../scrapers/index.js';

const STATUS_URL_PATTERN = /https?:\/\/[^\s]+\/@[^\s]+\/\d+/i;
const SEARCH_LIMIT = 10;

async function sendStatus(m, status) {
    const caption = [status.text, `— @${status.account.acct}`, status.url].filter(Boolean).join('\n').slice(0, 1000);
    const videos = status.media.filter(item => item.type === 'video' || item.type === 'gifv');
    const images = status.media.filter(item => item.type === 'image');
    if (videos.length > 0) {
        const bytes = await fetchBytes(videos[0].url, { maxBytes: 100 * 1024 * 1024 });
        await m.reply({ video: bytes, mimetype: 'video/mp4', caption, gifPlayback: videos[0].type === 'gifv' });
        return;
    }
    if (images.length > 0) {
        const downloaded = await Promise.all(images.map(item =>
            fetchBytes(item.url, { maxBytes: 25 * 1024 * 1024 }).catch(() => null)));
        const photos = downloaded.filter(Boolean);
        if (photos.length === 1) {
            await m.reply({ image: photos[0], caption });
            return;
        }
        if (photos.length > 1) {
            await sendAlbum(m, photos);
            await m.reply(caption);
            return;
        }
    }
    await m.reply(caption || 'Post tanpa teks dan media.');
}

export default {
    name: 'mastodon',
    aliases: ['masto'],
    description: 'Download, search, and stalk Mastodon',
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
        const url = findUrl(text, STATUS_URL_PATTERN) ?? findUrl(m.quoted?.text ?? '', STATUS_URL_PATTERN);
        const [subcommand, ...rest] = text.split(/\s+/);
        const argument = rest.join(' ').trim();
        if (!text && !url) {
            await m.reply([
                'Cara pakai .mastodon:',
                '.masto <link post> — download post',
                '.masto search <kata kunci> — cari akun',
                '.masto tag <hashtag> — post dari hashtag',
                '.masto stalk <acct / link profil> — profil akun',
                '.masto posts <acct> — post terbaru akun',
            ].join('\n'));
            return;
        }
        await setProcessing(m, true);
        try {
            const mastodon = await loadScraper('mastodon');
            if (url && subcommand !== 'search' && subcommand !== 'tag') {
                const status = await mastodon.getStatus(url);
                if (status.sensitive && isBlockedQuery(`${status.text} ${status.account.acct}`)) {
                    await m.reply('Post 18+ itu diblokir.');
                    return;
                }
                await sendStatus(m, status);
                return;
            }
            if ((subcommand === 'search' || subcommand === 'tag') && isBlockedQuery(argument)) {
                await m.reply('Kata kunci itu diblokir untuk pencarian Mastodon.');
                return;
            }
            if (subcommand === 'search') {
                const accounts = await mastodon.searchAccounts(argument, { limit: SEARCH_LIMIT });
                if (accounts.length === 0) {
                    await m.reply(`Tidak ada akun untuk "${argument}".`);
                    return;
                }
                const lines = accounts.map((account, index) =>
                    `${index + 1}. @${account.acct} (${account.displayName})\n    ${account.url}`);
                await m.reply(`Akun Mastodon untuk "${argument}":\n\n${lines.join('\n')}`);
                return;
            }
            if (subcommand === 'tag') {
                const statuses = await mastodon.searchHashtag(argument, { limit: SEARCH_LIMIT });
                if (statuses.length === 0) {
                    await m.reply(`Tidak ada post untuk hashtag "${argument}".`);
                    return;
                }
                const lines = statuses.map((status, index) =>
                    `${index + 1}. @${status.account.acct}: ${status.text.slice(0, 100)}\n    ${status.url}`);
                await m.reply(`Post Mastodon #${argument.replace(/^#/, '')}:\n\n${lines.join('\n')}`);
                return;
            }
            if (subcommand === 'stalk') {
                const account = await mastodon.getAccount(argument);
                const lines = [
                    `@${account.acct} (${account.displayName})`,
                    account.note,
                    `${account.followersCount.toLocaleString('id-ID')} pengikut • ${account.followingCount.toLocaleString('id-ID')} mengikuti • ${account.statusesCount.toLocaleString('id-ID')} post`,
                    account.url,
                ].filter(Boolean);
                if (account.avatar) {
                    const bytes = await fetchBytes(account.avatar, { maxBytes: 25 * 1024 * 1024 }).catch(() => null);
                    if (bytes) {
                        await m.reply({ image: bytes, caption: lines.join('\n').slice(0, 1000) });
                        return;
                    }
                }
                await m.reply(lines.join('\n'));
                return;
            }
            if (subcommand === 'posts') {
                const statuses = await mastodon.getAccountStatuses(argument, { limit: 5 });
                if (statuses.length === 0) {
                    await m.reply('Akun itu tidak punya post publik.');
                    return;
                }
                const lines = statuses.map((status, index) =>
                    `${index + 1}. ${status.text.slice(0, 100)}\n    ${status.url}`);
                await m.reply(`Post terbaru ${argument}:\n\n${lines.join('\n')}`);
                return;
            }
            await m.reply('Subcommand tidak dikenal. Ketik .masto untuk melihat cara pakai.');
        } catch (error) {
            await m.reply(`Gagal mengakses Mastodon: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
