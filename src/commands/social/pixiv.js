/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

import { fetchBytes, runFfmpeg, sendAlbum, setProcessing } from '../../lib/media-helpers.js';
import { loadScraper } from '../../scrapers/index.js';

const PXIMG_HEADERS = { referer: 'https://www.pixiv.net/' };
const SEARCH_LIMIT = 10;

function formatCount(value) {
    return typeof value === 'number' ? value.toLocaleString('id-ID') : '-';
}

async function sendArtworksAlbum(m, artworks, caption) {
    const downloaded = await Promise.all(artworks.map(artwork =>
        fetchBytes(artwork.image, { maxBytes: 25 * 1024 * 1024, headers: PXIMG_HEADERS }).catch(() => null)));
    const photos = downloaded.filter(Boolean);
    if (photos.length === 0) {
        await m.reply('Artwork ditemukan, tapi gambarnya gagal diunduh.');
        return;
    }
    await sendAlbum(m, photos);
    const lines = artworks.slice(0, photos.length).map((artwork, index) =>
        `${index + 1}. ${artwork.title || 'Tanpa judul'} — ${artwork.userName || '-'} (artwork ${artwork.id}, user ${artwork.userId})`);
    await m.reply(`${caption}\n\n${lines.join('\n')}`);
}

function unzipFrames(zip) {
    const frames = new Map();
    let offset = 0;
    while (offset + 30 <= zip.length && zip.readUInt32LE(offset) === 0x04034b50) {
        const method = zip.readUInt16LE(offset + 8);
        const compressedSize = zip.readUInt32LE(offset + 18);
        const nameLength = zip.readUInt16LE(offset + 26);
        const extraLength = zip.readUInt16LE(offset + 28);
        const name = zip.toString('utf8', offset + 30, offset + 30 + nameLength);
        const dataStart = offset + 30 + nameLength + extraLength;
        const compressed = zip.subarray(dataStart, dataStart + compressedSize);
        frames.set(name, method === 8 ? inflateRawSync(compressed) : Buffer.from(compressed));
        offset = dataStart + compressedSize;
    }
    return frames;
}

async function ugoiraToMp4(pixiv, artworkId) {
    const { zipUrl, frames } = await pixiv.getUgoira(artworkId);
    const zip = await fetchBytes(zipUrl, { maxBytes: 100 * 1024 * 1024, headers: PXIMG_HEADERS });
    const files = unzipFrames(zip);
    const dir = await mkdtemp(join(tmpdir(), 'itsuki-ugoira-'));
    try {
        const lines = [];
        for (const frame of frames) {
            const bytes = files.get(frame.file);
            if (!bytes) {
                continue;
            }
            await writeFile(join(dir, frame.file), bytes);
            lines.push(`file '${frame.file}'`, `duration ${(frame.delay || 100) / 1000}`);
        }
        if (lines.length === 0) {
            throw new Error('frame ugoira kosong');
        }
        lines.push(lines[lines.length - 2]);
        await writeFile(join(dir, 'frames.txt'), lines.join('\n'));
        const output = join(dir, 'out.mp4');
        await runFfmpeg([
            '-f', 'concat', '-safe', '0', '-i', join(dir, 'frames.txt'),
            '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
            '-y', output,
        ], { timeoutMs: 120000 });
        return await readFile(output);
    } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
}

export default {
    name: 'pixiv',
    aliases: [],
    description: 'Download, search, and stalk Pixiv',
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
                'Cara pakai .pixiv:',
                '.pixiv <link artwork / id> — download artwork',
                '.pixiv search <kata kunci> — cari artwork',
                '.pixiv video <kata kunci> — cari ugoira (animasi)',
                '.pixiv stalk <user id / link user> — profil user',
                '.pixiv works <user id> — artwork terbaru user',
            ].join('\n'));
            return;
        }
        await setProcessing(m, true);
        try {
            const pixiv = await loadScraper('pixiv');
            if (subcommand === 'search') {
                const artworks = await pixiv.searchArtworks(argument, { limit: SEARCH_LIMIT });
                if (artworks.length === 0) {
                    await m.reply(`Tidak ada artwork untuk "${argument}".`);
                    return;
                }
                await sendArtworksAlbum(m, artworks, `Hasil Pixiv untuk "${argument}":`);
                return;
            }
            if (subcommand === 'video') {
                const artworks = await pixiv.searchUgoira(argument, { limit: 3 });
                if (artworks.length === 0) {
                    await m.reply(`Tidak ada ugoira untuk "${argument}".`);
                    return;
                }
                const items = [];
                for (const artwork of artworks) {
                    try {
                        items.push({ type: 'video', bytes: await ugoiraToMp4(pixiv, artwork.id), gifPlayback: true });
                    } catch {
                        continue;
                    }
                }
                if (items.length === 0) {
                    await m.reply('Ugoira ditemukan, tapi gagal dikonversi.');
                    return;
                }
                if (items.length === 1) {
                    await m.reply({ video: items[0].bytes, mimetype: 'video/mp4', gifPlayback: true });
                } else {
                    for (const item of items) {
                        await m.reply({ video: item.bytes, mimetype: 'video/mp4', gifPlayback: true });
                    }
                }
                const lines = artworks.slice(0, items.length).map((artwork, index) =>
                    `${index + 1}. ${artwork.title || 'Tanpa judul'} — ${artwork.userName || '-'} (artwork ${artwork.id}, user ${artwork.userId})`);
                await m.reply(`Ugoira Pixiv untuk "${argument}":\n\n${lines.join('\n')}`);
                return;
            }
            if (subcommand === 'stalk') {
                const userId = pixiv.parseUserId(argument);
                if (!userId) {
                    await m.reply('Kirim .pixiv stalk bersama user id atau link profil Pixiv.');
                    return;
                }
                const user = await pixiv.getUser(userId);
                const lines = [
                    `${user.name} (@${user.pixivId || user.userId})`,
                    user.comment,
                    `${formatCount(user.illustCount)} illust • ${formatCount(user.mangaCount)} manga • ${formatCount(user.novelCount)} novel`,
                    user.url,
                ].filter(Boolean);
                if (user.image) {
                    const bytes = await fetchBytes(user.image, { maxBytes: 25 * 1024 * 1024, headers: PXIMG_HEADERS }).catch(() => null);
                    if (bytes) {
                        await m.reply({ image: bytes, caption: lines.join('\n').slice(0, 1000) });
                        return;
                    }
                }
                await m.reply(lines.join('\n'));
                return;
            }
            if (subcommand === 'works') {
                const userId = pixiv.parseUserId(argument);
                if (!userId) {
                    await m.reply('Kirim .pixiv works bersama user id Pixiv.');
                    return;
                }
                const artworks = await pixiv.getUserArtworks(userId, { limit: SEARCH_LIMIT });
                if (artworks.length === 0) {
                    await m.reply('User itu tidak punya artwork publik.');
                    return;
                }
                await sendArtworksAlbum(m, artworks, `Artwork terbaru user ${userId}:`);
                return;
            }
            const artworkId = pixiv.parseArtworkId(text) ?? pixiv.parseArtworkId(m.quoted?.text ?? '');
            if (!artworkId) {
                await m.reply('Kirim .pixiv bersama link artwork atau id-nya. Ketik .pixiv untuk cara pakai.');
                return;
            }
            const artwork = await pixiv.getArtwork(artworkId);
            const caption = [
                artwork.title,
                `oleh ${artwork.userName || '-'} (${artwork.userId})`,
                artwork.description,
                artwork.tags.length > 0 ? `#${artwork.tags.join(' #')}` : '',
                artwork.url,
            ].filter(Boolean).join('\n').slice(0, 1000);
            if (artwork.illustType === 2) {
                const bytes = await ugoiraToMp4(pixiv, artworkId);
                await m.reply({ video: bytes, mimetype: 'video/mp4', gifPlayback: true, caption });
                return;
            }
            const pages = artwork.pages.length > 0 ? artwork.pages : [{ original: artwork.original, regular: artwork.image }];
            const downloaded = await Promise.all(pages.slice(0, 10).map(page =>
                fetchBytes(page.original || page.regular, { maxBytes: 25 * 1024 * 1024, headers: PXIMG_HEADERS })
                    .catch(() => fetchBytes(page.regular, { maxBytes: 25 * 1024 * 1024, headers: PXIMG_HEADERS }).catch(() => null))));
            const photos = downloaded.filter(Boolean);
            if (photos.length === 0) {
                await m.reply('Artwork ditemukan, tapi gambarnya gagal diunduh.');
                return;
            }
            if (photos.length === 1) {
                await m.reply({ image: photos[0], caption });
            } else {
                await sendAlbum(m, photos);
                await m.reply(caption);
            }
        } catch (error) {
            await m.reply(`Gagal mengakses Pixiv: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
