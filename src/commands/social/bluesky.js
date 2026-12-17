/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { isAdultContent, isBlockedQuery } from '../../lib/content-guard.js';
import { fetchBytes, findUrl, runFfmpeg, sendAlbum, setProcessing } from '../../lib/media-helpers.js';
import { loadScraper } from '../../scrapers/index.js';

const BSKY_URL_PATTERN = /https?:\/\/bsky\.app\/profile\/[^\s]+/i;
const SEARCH_LIMIT = 10;

function formatCount(value) {
    return typeof value === 'number' ? value.toLocaleString('id-ID') : '-';
}

async function downloadVideo(playlist) {
    const dir = await mkdtemp(join(tmpdir(), 'itsuki-bsky-'));
    try {
        const output = join(dir, 'out.mp4');
        await runFfmpeg(['-i', playlist, '-c', 'copy', '-movflags', '+faststart', '-y', output],
            { timeoutMs: 180000 });
        return await readFile(output);
    } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
}

async function sendPost(m, post) {
    const caption = [
        post.text,
        `— @${post.author.handle}`,
        post.url,
    ].filter(Boolean).join('\n').slice(0, 1000);
    if (post.video) {
        const bytes = await downloadVideo(post.video);
        await m.reply({ video: bytes, mimetype: 'video/mp4', caption });
        return;
    }
    if (post.images.length > 0) {
        const downloaded = await Promise.all(post.images.map(image =>
            fetchBytes(image, { maxBytes: 25 * 1024 * 1024 }).catch(() => null)));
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
    name: 'bluesky',
    aliases: ['bsky'],
    description: 'Download, search, and stalk Bluesky',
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
        const url = findUrl(text, BSKY_URL_PATTERN) ?? findUrl(m.quoted?.text ?? '', BSKY_URL_PATTERN);
        const [subcommand, ...rest] = text.split(/\s+/);
        const argument = rest.join(' ').trim();
        if (!text && !url) {
            await m.reply([
                'Cara pakai .bluesky:',
                '.bsky <link post> — download post',
                '.bsky search <kata kunci> — cari post',
                '.bsky user <kata kunci> — cari user',
                '.bsky stalk <handle / link profil> — profil user',
                '.bsky posts <handle / link profil> — post terbaru user',
            ].join('\n'));
            return;
        }
        await setProcessing(m, true);
        try {
            const bluesky = await loadScraper('bluesky');
            if (url && url.includes('/post/') && subcommand !== 'search') {
                const post = await bluesky.getPost(url);
                if (isBlockedQuery(`${post.text} ${post.author.handle}`)
                    && (post.labels?.length > 0 || isAdultContent(`${post.text} ${post.author.handle}`))) {
                    await m.reply('Post 18+ itu diblokir.');
                    return;
                }
                await sendPost(m, post);
                return;
            }
            if (subcommand === 'search') {
                if (isBlockedQuery(argument)) {
                    await m.reply('Kata kunci itu diblokir untuk pencarian Bluesky.');
                    return;
                }
                const posts = await bluesky.searchPosts(argument, { limit: SEARCH_LIMIT });
                if (posts.length === 0) {
                    await m.reply(`Tidak ada post untuk "${argument}".`);
                    return;
                }
                const lines = posts.map((post, index) =>
                    `${index + 1}. @${post.author.handle}: ${post.text.slice(0, 120)}\n    ${post.url}`);
                await m.reply(`Hasil Bluesky untuk "${argument}":\n\n${lines.join('\n')}`);
                return;
            }
            if (subcommand === 'user') {
                const users = await bluesky.searchUsers(argument, { limit: SEARCH_LIMIT });
                if (users.length === 0) {
                    await m.reply(`Tidak ada user untuk "${argument}".`);
                    return;
                }
                const lines = users.map((user, index) =>
                    `${index + 1}. @${user.handle} (${user.displayName || '-'})`);
                await m.reply(`User Bluesky untuk "${argument}":\n\n${lines.join('\n')}`);
                return;
            }
            if (subcommand === 'stalk') {
                const profile = await bluesky.getProfile(argument);
                const lines = [
                    `@${profile.handle} (${profile.displayName || '-'})`,
                    profile.description,
                    `${formatCount(profile.followersCount)} pengikut • ${formatCount(profile.followsCount)} mengikuti • ${formatCount(profile.postsCount)} post`,
                    profile.url,
                ].filter(Boolean);
                if (profile.avatar) {
                    const bytes = await fetchBytes(profile.avatar, { maxBytes: 25 * 1024 * 1024 }).catch(() => null);
                    if (bytes) {
                        await m.reply({ image: bytes, caption: lines.join('\n').slice(0, 1000) });
                        return;
                    }
                }
                await m.reply(lines.join('\n'));
                return;
            }
            if (subcommand === 'posts') {
                let posts = await bluesky.getAuthorPosts(argument, { limit: 5 });
                if (isBlockedQuery(argument)) {
                    posts = posts.filter(post => !(post.labels?.length > 0
                        || isAdultContent(`${post.text} ${post.author.handle}`)));
                }
                if (posts.length === 0) {
                    await m.reply('User itu tidak punya post publik.');
                    return;
                }
                const lines = posts.map((post, index) =>
                    `${index + 1}. ${post.text.slice(0, 120)}\n    ${post.url}`);
                await m.reply(`Post terbaru ${argument}:\n\n${lines.join('\n')}`);
                return;
            }
            await m.reply('Subcommand tidak dikenal. Ketik .bsky untuk melihat cara pakai.');
        } catch (error) {
            await m.reply(`Gagal mengakses Bluesky: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
