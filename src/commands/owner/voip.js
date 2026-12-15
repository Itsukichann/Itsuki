/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { readFile, stat } from 'node:fs/promises';
import { BotError } from '../../lib/errors.js';
import { resolveMediaSource } from '../../lib/call-media.js';

const CALL_LINK_PREFIX = 'https://call.whatsapp.com/';
const MAX_RECORDING_SEND_BYTES = 16 * 1024 * 1024;

const USAGE = [
    '.voip call <target> [video] [audio:<sumber>] [video:<sumber>]',
    '.voip link [audio|video]',
    '.voip join <url> [video]',
    '.voip play [sumber]',
    '.voip playvideo [sumber]',
    '.voip hangup',
    '.voip status',
    '.voip record [on|off]',
    '.voip rekaman [id]',
    '',
    'Target: JID user, nomor, JID grup, atau daftar nomor dipisah koma. Tanpa target: di dalam grup berarti grup itu, di chat pribadi berarti orang itu.',
    'Sumber: path file di folder bot, URL, atau kosong untuk media yang di-reply.',
].join('\n');

function firstLine(text) {
    return String(text ?? '').split(/\r?\n/, 1)[0].trim();
}

function normalizeDirectTarget(entry) {
    const trimmed = entry.trim().replace(/^@/, '');
    if (trimmed === '') {
        return undefined;
    }
    if (/^\d+$/.test(trimmed)) {
        return `${trimmed}@s.whatsapp.net`;
    }
    if (trimmed.includes('@')) {
        return trimmed;
    }
    return undefined;
}

function classifyTarget(token, m) {
    if (token === undefined || token === '') {
        if (m.isGroup) {
            return { kind: 'group', target: m.chat };
        }
        return { kind: 'direct', target: m.chat };
    }
    if (token.endsWith('@g.us')) {
        return { kind: 'group', target: token };
    }
    if (token.includes(',')) {
        const targets = [];
        for (const entry of token.split(',')) {
            const normalized = normalizeDirectTarget(entry);
            if (normalized === undefined) {
                return undefined;
            }
            targets.push(normalized);
        }
        if (targets.length === 0) {
            return undefined;
        }
        if (targets.length === 1) {
            return { kind: 'direct', target: targets[0] };
        }
        return { kind: 'group', target: targets };
    }
    const direct = normalizeDirectTarget(token);
    if (direct === undefined) {
        return undefined;
    }
    return { kind: 'direct', target: direct };
}

function specFromToken(value, mediaKind) {
    if (value === 'quoted') {
        return { kind: 'quoted' };
    }
    if (value.startsWith('http://') || value.startsWith('https://')) {
        return { kind: 'url', value };
    }
    return { kind: 'file', value };
}

function parseMediaOption(token) {
    const index = token.indexOf(':');
    if (index <= 0) {
        return null;
    }
    const key = token.slice(0, index);
    const value = token.slice(index + 1);
    if ((key === 'audio' || key === 'video') && value !== '') {
        return { key, spec: specFromToken(value, key) };
    }
    return null;
}

function parsePlaySpec(rest, mediaKind) {
    const text = rest.trim();
    if (text === '') {
        return { kind: 'quoted' };
    }
    return specFromToken(text, mediaKind);
}

function formatDuration(startedAt) {
    const seconds = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
    const minutes = Math.floor(seconds / 60);
    return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

async function readRecordingAudio(audioPath) {
    try {
        const info = await stat(audioPath);
        if (!info.isFile() || info.size > MAX_RECORDING_SEND_BYTES) {
            return null;
        }
        return await readFile(audioPath);
    } catch {
        return null;
    }
}

async function dropSource(source) {
    if (source) {
        try {
            await source.cleanup();
        } catch {
        }
    }
}

/**
 * Owner-only voice and video calls. Incoming calls are accepted
 * automatically for staff only by the calls module; this command
 * only starts calls, plays media into the active call, manages
 * call links, toggles recording, sends saved recordings, and ends
 * calls. Media sources resolve through the shared resolver:
 * bot-relative files, URLs, or the replied message's media.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {string[]} opts.args - Tokens after the command name.
 * @param {object} [opts.calls] - Calls handle, or null when VoIP is disabled.
 */
export default {
    name: 'voip',
    description: 'Panggilan suara/video: mulai, jawab otomatis staff, putar media, call link, rekaman (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    async run(m, { args, calls }) {
        if (!calls) {
            await m.reply('Panggilan (VoIP) belum aktif. Aktifkan toggles.calls di config.js lalu restart bot.');
            return;
        }
        const [subcommand, ...rest] = args;
        if (subcommand === undefined) {
            await m.reply(USAGE);
            return;
        }
        try {
            if (subcommand === 'status') {
                const status = calls.getStatus();
                if (status === null) {
                    await m.reply(`Tidak ada panggilan aktif.\nRekaman: ${calls.isRecordEnabled() ? 'aktif' : 'nonaktif'}.`);
                    return;
                }
                const lines = [
                    `Panggilan aktif (${status.direction === 'incoming' ? 'masuk' : 'keluar'}, ${status.video ? 'video' : 'audio'}${status.isGroup ? ', grup' : ''}).`,
                    `Target: ${status.targetLabel}`,
                    `Status: ${status.connection ?? 'tidak diketahui'}`,
                    `Durasi: ${formatDuration(status.startedAt)}`,
                    `Rekaman: ${calls.isRecordEnabled() ? 'aktif' : 'nonaktif'}${status.recording ? ' (panggilan ini direkam)' : ''}`,
                    `Peserta: ${status.peers.join(', ')}`,
                ];
                await m.reply(lines.join('\n'));
                return;
            }
            if (subcommand === 'record') {
                const arg = rest[0];
                if (arg === undefined) {
                    await m.reply(`Rekaman: ${calls.isRecordEnabled() ? 'aktif' : 'nonaktif'}.`);
                    return;
                }
                if (arg !== 'on' && arg !== 'off') {
                    await m.reply('Pakai: .voip record [on|off]');
                    return;
                }
                const enabled = calls.setRecordEnabled(arg === 'on');
                const suffix = calls.isActive() ? ' Berlaku mulai panggilan berikutnya.' : '';
                await m.reply(`Rekaman ${enabled ? 'diaktifkan' : 'dimatikan'}.${suffix}`);
                return;
            }
            if (subcommand === 'rekaman') {
                const id = rest[0];
                if (id !== undefined && !/^[A-Za-z0-9._-]+$/.test(id)) {
                    await m.reply('Id rekaman tidak valid.');
                    return;
                }
                const recordings = await calls.listRecordings();
                const entry = id === undefined ? recordings[0] : recordings.find((item) => item.id === id);
                if (entry === undefined || entry.audioPath === undefined || !entry.audioPath.endsWith('.ogg')) {
                    await m.reply(id === undefined ? 'Belum ada rekaman yang bisa dikirim.' : 'Rekaman tidak ditemukan atau belum bisa dikirim.');
                    return;
                }
                const data = await readRecordingAudio(entry.audioPath);
                if (data === null) {
                    await m.reply('Rekaman tidak bisa dibaca.');
                    return;
                }
                await m.reply({ audio: data, mimetype: 'audio/ogg; codecs=opus', ptt: true });
                return;
            }
            if (subcommand === 'hangup') {
                const ended = await calls.hangupActive();
                await m.reply(ended ? 'Panggilan ditutup.' : 'Tidak ada panggilan aktif.');
                return;
            }
            if (subcommand === 'link') {
                const media = rest[0] === 'video' ? 'video' : 'audio';
                const url = await calls.createLink(media);
                await m.reply(`Call link (${media}):\n${url}`);
                return;
            }
            if (subcommand === 'join') {
                const url = rest[0] ?? '';
                if (!url.startsWith(CALL_LINK_PREFIX)) {
                    await m.reply('URL call link tidak valid.');
                    return;
                }
                const video = rest[1] === 'video';
                await calls.joinLink(url, { video });
                await m.reply(`Bergabung ke call link${video ? ' (video)' : ''}.`);
                return;
            }
            if (subcommand === 'call') {
                let targetToken;
                let video = false;
                let audioSpec = null;
                let videoSpec = null;
                for (const token of rest) {
                    if (token === 'video') {
                        video = true;
                        continue;
                    }
                    const option = parseMediaOption(token);
                    if (option !== null) {
                        if (option.key === 'audio') {
                            audioSpec = option.spec;
                        } else {
                            videoSpec = option.spec;
                        }
                        continue;
                    }
                    if (targetToken === undefined) {
                        targetToken = token;
                    }
                }
                const classified = classifyTarget(targetToken, m);
                if (classified === undefined) {
                    await m.reply(`Target panggilan tidak valid.\n${USAGE}`);
                    return;
                }
                if (videoSpec !== null) {
                    video = true;
                }
                const maxBytes = (calls.settings?.maxMediaMB ?? 100) * 1024 * 1024;
                const settings = { video };
                try {
                    if (audioSpec !== null) {
                        settings.audio = await resolveMediaSource(audioSpec, 'audio', {
                            maxBytes,
                            downloadQuoted: (type) => m.resolveMedia(type),
                        });
                    }
                    if (videoSpec !== null) {
                        settings.videoFile = await resolveMediaSource(videoSpec, 'video', {
                            maxBytes,
                            downloadQuoted: (type) => m.resolveMedia(type),
                        });
                    }
                } catch (error) {
                    await dropSource(settings.audio);
                    throw error;
                }
                if (classified.kind === 'direct') {
                    await calls.startDirect(classified.target, settings);
                } else {
                    await calls.startGroup(classified.target, settings);
                }
                await m.reply(`Memanggil ${classified.target}...`);
                return;
            }
            if (subcommand === 'play' || subcommand === 'playvideo') {
                const mediaKind = subcommand === 'play' ? 'audio' : 'video';
                const spec = parsePlaySpec(rest.join(' '), mediaKind);
                const source = await resolveMediaSource(spec, mediaKind, {
                    maxBytes: (calls.settings?.maxMediaMB ?? 100) * 1024 * 1024,
                    downloadQuoted: (type) => m.resolveMedia(type),
                });
                if (mediaKind === 'audio') {
                    await calls.playAudio(source);
                    await m.reply('Memutar audio ke panggilan.');
                } else {
                    await calls.playVideo(source);
                    await m.reply('Memutar video ke panggilan.');
                }
                return;
            }
            await m.reply(USAGE);
        } catch (error) {
            if (error instanceof BotError) {
                await m.reply(firstLine(error.message));
                return;
            }
            throw error;
        }
    },
};
