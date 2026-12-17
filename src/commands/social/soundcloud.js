/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fetchBytes, findUrl, runFfmpeg, setProcessing } from '../../lib/media-helpers.js';
import { loadScraper } from '../../scrapers/index.js';

const SC_URL_PATTERN = /https?:\/\/(?:www\.)?soundcloud\.com\/[^\s]+/i;
const SEARCH_LIMIT = 10;

function formatDuration(ms) {
    const seconds = Math.round((ms ?? 0) / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

async function downloadTrack(m, soundcloud, track) {
    const stream = await soundcloud.getStreamUrl(track);
    let bytes;
    if (stream.protocol === 'progressive') {
        bytes = await fetchBytes(stream.url, { maxBytes: 100 * 1024 * 1024 });
    } else {
        const dir = await mkdtemp(join(tmpdir(), 'itsuki-sc-'));
        try {
            const output = join(dir, 'out.mp3');
            await runFfmpeg(['-i', stream.url, '-c:a', 'libmp3lame', '-q:a', '2', '-y', output],
                { timeoutMs: 300000 });
            bytes = await readFile(output);
        } finally {
            await rm(dir, { recursive: true, force: true }).catch(() => {});
        }
    }
    const caption = `${track.title} — ${track.artist} (${formatDuration(track.durationMs)})\n${track.url}`;
    await m.reply({ audio: bytes, mimetype: 'audio/mpeg', fileName: `${track.title}.mp3`, caption: caption.slice(0, 1000) });
}

export default {
    name: 'soundcloud',
    aliases: ['sc'],
    description: 'Download, search, and stalk SoundCloud',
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
        const url = findUrl(text, SC_URL_PATTERN) ?? findUrl(m.quoted?.text ?? '', SC_URL_PATTERN);
        const [subcommand, ...rest] = text.split(/\s+/);
        const argument = rest.join(' ').trim();
        if (!text && !url) {
            await m.reply([
                'Cara pakai .soundcloud:',
                '.sc <link track> — download audio',
                '.sc search <kata kunci> — cari track',
                '.sc user <kata kunci> — cari user',
                '.sc stalk <link profil> — profil user',
            ].join('\n'));
            return;
        }
        await setProcessing(m, true);
        try {
            const soundcloud = await loadScraper('soundcloud');
            if (subcommand === 'search') {
                const tracks = await soundcloud.searchTracks(argument, { limit: SEARCH_LIMIT });
                if (tracks.length === 0) {
                    await m.reply(`Tidak ada track untuk "${argument}".`);
                    return;
                }
                const lines = tracks.map((track, index) =>
                    `${index + 1}. ${track.title} — ${track.artist} (${formatDuration(track.durationMs)})\n    ${track.url}`);
                await m.reply(`Hasil SoundCloud untuk "${argument}":\n\n${lines.join('\n')}`);
                return;
            }
            if (subcommand === 'user') {
                const users = await soundcloud.searchUsers(argument, { limit: SEARCH_LIMIT });
                if (users.length === 0) {
                    await m.reply(`Tidak ada user untuk "${argument}".`);
                    return;
                }
                const lines = users.map((user, index) =>
                    `${index + 1}. ${user.username} (${user.followersCount.toLocaleString('id-ID')} pengikut)\n    ${user.url}`);
                await m.reply(`User SoundCloud untuk "${argument}":\n\n${lines.join('\n')}`);
                return;
            }
            const target = subcommand === 'stalk' ? argument : url;
            if (!target) {
                await m.reply('Kirim .sc bersama link track, atau .sc stalk bersama link profil. Ketik .sc untuk cara pakai.');
                return;
            }
            const resolved = await soundcloud.resolveUrl(target);
            if (resolved.kind === 'user') {
                const user = resolved.user;
                const lines = [
                    user.username,
                    user.description,
                    `${user.followersCount.toLocaleString('id-ID')} pengikut • ${user.followsCount.toLocaleString('id-ID')} mengikuti • ${user.trackCount.toLocaleString('id-ID')} track`,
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
            await downloadTrack(m, soundcloud, resolved.track);
        } catch (error) {
            await m.reply(`Gagal mengakses SoundCloud: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
