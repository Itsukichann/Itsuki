/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { fetchBytes, findUrl, sendAlbum, sendAudioVersion, sendMediaAlbum, setProcessing } from '../../lib/media-helpers.js';
import { loadScraper } from '../../scrapers/index.js';

const PINTEREST_URL_PATTERN = /https?:\/\/(?:[a-z]+\.)?pinterest\.[a-z.]+\/[^\s]+|https?:\/\/pin\.it\/[^\s]+/i;
const SEARCH_LIMIT = 10;

function formatCount(value) {
    return typeof value === 'number' ? value.toLocaleString('id-ID') : '-';
}

async function sendPinsAlbum(m, pins, caption) {
    const downloaded = await Promise.all(pins.map(pin =>
        fetchBytes(pin.image, { maxBytes: 25 * 1024 * 1024 }).catch(() => null)));
    const photos = downloaded.filter(Boolean);
    if (photos.length === 0) {
        await m.reply('Pin ditemukan, tapi gambarnya gagal diunduh.');
        return;
    }
    await sendAlbum(m, photos);
    const lines = pins.slice(0, photos.length).map((pin, index) =>
        `${index + 1}. ${pin.title || 'Tanpa judul'}${pin.pinner ? ` — @${pin.pinner.username}` : ''}`);
    await m.reply(`${caption}\n\n${lines.join('\n')}`);
}

export default {
    name: 'pinterest',
    aliases: ['pin'],
    description: 'Download, search, and stalk Pinterest',
    category: 'downloader',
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
        const url = findUrl(text, PINTEREST_URL_PATTERN)
            ?? findUrl(m.quoted?.text ?? '', PINTEREST_URL_PATTERN);
        const [subcommand, ...rest] = text.split(/\s+/);
        const argument = rest.join(' ').trim();
        if (!url && !argument) {
            await m.reply([
                'Cara pakai .pinterest:',
                '.pin <link pin> — download pin',
                '.pin search <kata kunci> — cari pin',
                '.pin video <kata kunci> — cari video',
                '.pin user <kata kunci> — cari user',
                '.pin stalk <username> — profil dan board user',
                '.pin pins <username> — pin terbaru user',
            ].join('\n'));
            return;
        }
        await setProcessing(m, true);
        try {
            const pinterest = await loadScraper('pinterest');
            if (url && subcommand !== 'search') {
                const pin = await pinterest.getPin(url);
                const caption = [pin.title, pin.description].filter(Boolean).join('\n').slice(0, 1000);
                if (pin.video) {
                    const bytes = await fetchBytes(pin.video, { maxBytes: 100 * 1024 * 1024 });
                    await m.reply({ video: bytes, mimetype: 'video/mp4', caption });
                    await sendAudioVersion(m, bytes);
                } else {
                    const bytes = await fetchBytes(pin.image, { maxBytes: 25 * 1024 * 1024 });
                    await m.reply({ image: bytes, caption });
                }
                return;
            }
            if (subcommand === 'search') {
                const pins = await pinterest.searchPins(argument, { limit: SEARCH_LIMIT });
                if (pins.length === 0) {
                    await m.reply(`Tidak ada pin untuk "${argument}".`);
                    return;
                }
                await sendPinsAlbum(m, pins, `Hasil Pinterest untuk "${argument}":`);
                return;
            }
            if (subcommand === 'video') {
                const videos = await pinterest.searchVideos(argument, { limit: 5 });
                if (videos.length === 0) {
                    await m.reply(`Tidak ada video untuk "${argument}".`);
                    return;
                }
                const downloaded = await Promise.all(videos.map(video =>
                    fetchBytes(video.videoMp4, { maxBytes: 100 * 1024 * 1024 }).catch(() => null)));
                const items = downloaded.filter(Boolean).map(bytes => ({ type: 'video', bytes }));
                if (items.length === 0) {
                    await m.reply('Video ditemukan, tapi gagal diunduh.');
                    return;
                }
                if (items.length === 1) {
                    await m.reply({ video: items[0].bytes, mimetype: 'video/mp4' });
                } else {
                    await sendMediaAlbum(m, items);
                }
                const lines = videos.slice(0, items.length).map((video, index) =>
                    `${index + 1}. ${video.title || 'Tanpa judul'}${video.pinner ? ` — @${video.pinner.username}` : ''}`);
                await m.reply(`Video Pinterest untuk "${argument}":\n\n${lines.join('\n')}`);
                return;
            }
            if (subcommand === 'user') {
                const users = await pinterest.searchUsers(argument, { limit: SEARCH_LIMIT });
                if (users.length === 0) {
                    await m.reply(`Tidak ada user untuk "${argument}".`);
                    return;
                }
                const lines = users.map((user, index) =>
                    `${index + 1}. @${user.username} (${user.fullName || '-'})\n    ${formatCount(user.followerCount)} pengikut • ${formatCount(user.pinCount)} pin • ${formatCount(user.boardCount)} board`);
                await m.reply(`User Pinterest untuk "${argument}":\n\n${lines.join('\n')}`);
                return;
            }
            if (subcommand === 'stalk') {
                const user = await pinterest.getUser(argument);
                const lines = [
                    `@${user.username} (${user.fullName || '-'})`,
                    user.about,
                    `${formatCount(user.followerCount)} pengikut • ${formatCount(user.followingCount)} mengikuti`,
                    `${formatCount(user.pinCount)} pin • ${formatCount(user.boardCount)} board`,
                ].filter(Boolean);
                if (user.boards.length > 0) {
                    lines.push('', 'Board:', ...user.boards.slice(0, 15).map(board => `• ${board.name}`));
                }
                if (user.image) {
                    const bytes = await fetchBytes(user.image, { maxBytes: 25 * 1024 * 1024 }).catch(() => null);
                    if (bytes) {
                        await m.reply({ image: bytes, caption: lines.join('\n').slice(0, 1000) });
                        return;
                    }
                }
                await m.reply(lines.join('\n'));
                return;
            }
            if (subcommand === 'pins') {
                const pins = await pinterest.getUserPins(argument, { limit: SEARCH_LIMIT });
                if (pins.length === 0) {
                    await m.reply(`@${argument.replace(/^@/, '')} tidak punya pin publik.`);
                    return;
                }
                await sendPinsAlbum(m, pins, `Pin terbaru @${argument.replace(/^@/, '')}:`);
                return;
            }
            await m.reply('Subcommand tidak dikenal. Ketik .pin untuk melihat cara pakai.');
        } catch (error) {
            await m.reply(`Gagal mengakses Pinterest: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
