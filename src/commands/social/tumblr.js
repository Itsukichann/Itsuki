/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { fetchBytes, findUrl, sendAlbum, setProcessing } from '../../lib/media-helpers.js';
import { loadScraper } from '../../scrapers/index.js';

const TUMBLR_URL_PATTERN = /https?:\/\/(?:[a-z0-9-]+\.)?tumblr\.com\/[^\s]+/i;
const SEARCH_LIMIT = 10;

async function sendPost(m, post) {
    const caption = [post.text, `— ${post.blogName}`, post.url].filter(Boolean).join('\n').slice(0, 1000);
    if (post.videos.length > 0) {
        const bytes = await fetchBytes(post.videos[0], { maxBytes: 100 * 1024 * 1024 });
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
    name: 'tumblr',
    aliases: [],
    description: 'Download, search, and stalk Tumblr',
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
        const url = findUrl(text, TUMBLR_URL_PATTERN) ?? findUrl(m.quoted?.text ?? '', TUMBLR_URL_PATTERN);
        const [subcommand, ...rest] = text.split(/\s+/);
        const argument = rest.join(' ').trim();
        if (!text && !url) {
            await m.reply([
                'Cara pakai .tumblr:',
                '.tumblr <link post> — download post',
                '.tumblr search <kata kunci> — cari post',
                '.tumblr stalk <nama blog / link> — profil blog',
            ].join('\n'));
            return;
        }
        await setProcessing(m, true);
        try {
            const tumblr = await loadScraper('tumblr');
            if (subcommand === 'search') {
                const posts = await tumblr.searchPosts(argument, { limit: SEARCH_LIMIT });
                if (posts.length === 0) {
                    await m.reply(`Tidak ada post untuk "${argument}".`);
                    return;
                }
                const lines = posts.map((post, index) =>
                    `${index + 1}. ${post.blogName}: ${post.text.slice(0, 100) || '(media)'}\n    ${post.url}`);
                await m.reply(`Hasil Tumblr untuk "${argument}":\n\n${lines.join('\n')}`);
                return;
            }
            if (subcommand === 'stalk') {
                const blog = await tumblr.getBlog(argument);
                const lines = [blog.title, blog.description, blog.url].filter(Boolean);
                if (blog.avatar) {
                    const bytes = await fetchBytes(blog.avatar, { maxBytes: 25 * 1024 * 1024 }).catch(() => null);
                    if (bytes) {
                        await m.reply({ image: bytes, caption: lines.join('\n').slice(0, 1000) });
                        return;
                    }
                }
                await m.reply(lines.join('\n'));
                return;
            }
            if (!url) {
                await m.reply('Kirim .tumblr bersama link post. Ketik .tumblr untuk cara pakai.');
                return;
            }
            await sendPost(m, await tumblr.getPost(url));
        } catch (error) {
            await m.reply(`Gagal mengakses Tumblr: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
