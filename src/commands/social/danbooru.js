/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { isBlockedQuery } from '../../lib/content-guard.js';
import { fetchBytes, runFfmpeg, sendAlbum, sendFileByType, sendMediaAlbum, setProcessing } from '../../lib/media-helpers.js';
import { loadScraper } from '../../scrapers/index.js';

const SEARCH_LIMIT = 10;

async function normalizeVideo(bytes) {
    const dir = await mkdtemp(join(tmpdir(), 'itsuki-danbooru-'));
    try {
        const input = join(dir, 'in.mp4');
        const output = join(dir, 'out.mp4');
        await writeFile(input, bytes);
        await runFfmpeg([
            '-i', input,
            '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=30',
            '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
            '-an', '-y', output,
        ], { timeoutMs: 120000 });
        return await readFile(output);
    } catch {
        return bytes;
    } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
}

export default {
    name: 'danbooru',
    aliases: ['dbooru'],
    description: 'Search and download Danbooru posts',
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
                'Cara pakai .danbooru:',
                '.danbooru search <tag> — cari post, contoh: nakano_itsuki',
                '.danbooru <link post / id> — download post',
                '.danbooru video <tag> — cari video',
                '.danbooru r18 <tag> — cari post 18+',
                '.danbooru stalk <user id / nama> — profil uploader',
                '.danbooru tag <kata> — saran tag',
            ].join('\n'));
            return;
        }
        await setProcessing(m, true);
        try {
            const danbooru = await loadScraper('danbooru');
            if (subcommand === 'tag') {
                const tags = await danbooru.suggestTags(argument, { limit: SEARCH_LIMIT });
                if (tags.length === 0) {
                    await m.reply(`Tidak ada tag untuk "${argument}".`);
                    return;
                }
                const lines = tags.map((tag, index) =>
                    `${index + 1}. ${tag.name} (${tag.postCount.toLocaleString('id-ID')} post)`);
                await m.reply(`Saran tag Danbooru untuk "${argument}":\n\n${lines.join('\n')}`);
                return;
            }
            if (subcommand === 'stalk') {
                const user = await danbooru.getUser(argument);
                await m.reply([
                    `${user.name} (${user.level || '-'})`,
                    `${user.uploadCount.toLocaleString('id-ID')} upload • ${user.updateCount.toLocaleString('id-ID')} edit`,
                    `bergabung ${String(user.createdAt).slice(0, 10)}`,
                    user.url,
                ].join('\n'));
                return;
            }
            if (subcommand === 'search' || subcommand === 'video' || subcommand === 'r18') {
                const isVideo = subcommand === 'video' || (subcommand === 'r18' && argument.startsWith('video '));
                const isR18 = subcommand === 'r18' || (subcommand === 'video' && argument.startsWith('r18 '));
                const query = argument.replace(/^(video|r18)\s+/, '');
                if (isR18 && isBlockedQuery(query)) {
                    await m.reply('Kata kunci itu diblokir untuk pencarian 18+.');
                    return;
                }
                const posts = await danbooru.searchPosts(query, {
                    limit: isVideo ? 5 : SEARCH_LIMIT,
                    rating: isR18 ? 'e' : 'g',
                    extraTags: isVideo ? 'filetype:mp4' : '',
                });
                if (posts.length === 0) {
                    await m.reply(`Tidak ada post untuk tag "${query}". Coba .danbooru tag ${query} untuk saran tag.`);
                    return;
                }
                const downloaded = await Promise.all(posts.map(post =>
                    fetchBytes(post.fileUrl,
                        { maxBytes: 100 * 1024 * 1024, userAgent: 'ItsukiWhatsAppBot/1.0' }).catch(() => null)));
                const photos = downloaded.filter(Boolean);
                if (photos.length === 0) {
                    await m.reply('Post ditemukan, tapi medianya gagal diunduh.');
                    return;
                }
                if (isVideo) {
                    for (let index = 0; index < photos.length; index++) {
                        photos[index] = await normalizeVideo(photos[index]);
                    }
                    if (photos.length === 1) {
                        await m.reply({ video: photos[0], mimetype: 'video/mp4' });
                    } else {
                        await sendMediaAlbum(m, photos.map(bytes => ({ type: 'video', bytes })));
                    }
                } else {
                    await sendAlbum(m, photos);
                }
                const lines = posts.slice(0, photos.length).map((post, index) =>
                    `${index + 1}. ${post.characterTags.join(', ') || post.tags.slice(0, 3).join(', ')} (post ${post.id})`);
                await m.reply(`Hasil Danbooru untuk "${query}":\n\n${lines.join('\n')}`);
                return;
            }
            const postId = danbooru.parsePostId(text) ?? danbooru.parsePostId(m.quoted?.text ?? '');
            if (!postId) {
                await m.reply('Kirim .danbooru bersama link post atau id-nya. Ketik .danbooru untuk cara pakai.');
                return;
            }
            const post = await danbooru.getPost(postId);
            if (post.rating === 'e' && isBlockedQuery(post.characterTags.join(' '))) {
                await m.reply('Post 18+ itu diblokir.');
                return;
            }
            const caption = [
                post.characterTags.join(', '),
                post.artistTags.length > 0 ? `artist: ${post.artistTags.join(', ')}` : '',
                post.url,
            ].filter(Boolean).join('\n');
            const bytes = await fetchBytes(post.fileUrl, { maxBytes: 100 * 1024 * 1024, userAgent: 'ItsukiWhatsAppBot/1.0' });
            await sendFileByType(m, { name: `danbooru-${post.id}.${post.fileExt}`, size: bytes.length, bytes }, caption);
        } catch (error) {
            await m.reply(`Gagal mengakses Danbooru: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
