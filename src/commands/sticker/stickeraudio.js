/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { downloadMediaMessage } from '@whiskeysockets/baileys';
import { BotError } from '../../lib/errors.js';
import { convertToStickerSound, convertToWebp, parseStickerText, stampSticker } from '../../lib/sticker-media.js';

const MAX_VIDEO_SECONDS = 10;
const MAX_SOUND_BYTES = 1024 * 1024;
const PENDING_TTL_MS = 5 * 60 * 1000;
const VISUAL_TYPES = new Set(['imageMessage', 'videoMessage', 'stickerMessage']);
const SOUND_TYPES = new Set(['audioMessage', 'videoMessage']);

const USAGE = 'Kirim gambar caption .sa, lalu kirim audio maks 30 detik caption .sa. Reply video maks 10 detik dengan .sa juga bisa, tambah custom untuk audio terpisah.';

const pending = new Map();
const MAX_PENDING_ENTRIES = 200;

function sweepPending() {
    const now = Date.now();
    for (const [key, entry] of pending) {
        if (now - entry.at > PENDING_TTL_MS) {
            pending.delete(key);
        }
    }
}

function setPending(key, entry) {
    pending.delete(key);
    pending.set(key, entry);
    while (pending.size > MAX_PENDING_ENTRIES) {
        pending.delete(pending.keys().next().value);
    }
}

function pendingKey(m) {
    return `${m.chat}:${m.sender ?? m.senderLid ?? ''}`;
}

function takePending(m) {
    const key = pendingKey(m);
    const entry = pending.get(key);
    if (!entry) {
        return null;
    }
    pending.delete(key);
    return Date.now() - entry.at > PENDING_TTL_MS ? null : entry;
}

function quotedType(m) {
    const message = m.quoted?.message;
    if (!message) {
        return undefined;
    }
    return Object.keys(message).find((key) => key.endsWith('Message'));
}

async function downloadQuoted(m, store) {
    const stored = store?.getMessage(m.quoted.key);
    const message = stored ?? m.quoted.message;
    return downloadMediaMessage({ key: m.quoted.key, message }, 'buffer', {});
}

async function sendStickerAudio(m, visualBytes, soundBytes, text, stickerConfig, soundSeconds) {
    const webpPromise = convertToWebp(visualBytes);
    let sound;
    try {
        sound = await convertToStickerSound(soundBytes, soundSeconds);
    } catch {
        webpPromise.catch(() => {});
        await m.reply('Audio-nya tidak bisa diambil. Coba audio atau video lain.');
        return;
    }
    if (sound.length > MAX_SOUND_BYTES) {
        webpPromise.catch(() => {});
        await m.reply('Sound stiker maks 1 MB. Coba audio yang lebih pendek.');
        return;
    }
    const webp = await webpPromise;
    const { emojis } = parseStickerText(text);
    await m.reply({ sticker: stampSticker(webp, text, stickerConfig), sound, ...(emojis ? { emojis } : {}) });
}

export default {
    name: 'stickeraudio',
    aliases: ['sa', 'as'],
    description: 'Buat stiker bersuara dari gambar/video dan audio.',
    category: 'sticker',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} [runtime] - Router runtime: command text, sticker config, store.
     */
    async run(m, runtime) {
        sweepPending();
        await m.react('🕒').catch(() => {});
        try {
            await runStickerAudio(m, runtime);
        } finally {
            await m.react('').catch(() => {});
        }
    },
};

async function runStickerAudio(m, runtime) {
        const { text = '', sticker: stickerConfig, store } = runtime ?? {};
        const ownType = m.type;
        const replyType = quotedType(m);
        const ownVisual = VISUAL_TYPES.has(ownType);
        const ownSound = SOUND_TYPES.has(ownType) && ownType !== 'videoMessage';
        const replyVisual = VISUAL_TYPES.has(replyType);
        const replySound = SOUND_TYPES.has(replyType) && replyType !== 'videoMessage';

        try {
            if (ownVisual && replySound) {
                const [visual, soundBytes] = await Promise.all([m.downloadMedia('buffer'), downloadQuoted(m, store)]);
                const visualBytes = visual.media;
                await sendStickerAudio(m, visualBytes, soundBytes, text, stickerConfig);
                return;
            }
            if (ownSound && replyVisual) {
                const [sound, visualBytes] = await Promise.all([m.downloadMedia('buffer'), downloadQuoted(m, store)]);
                const soundBytes = sound.media;
                await sendStickerAudio(m, visualBytes, soundBytes, text, stickerConfig);
                return;
            }
            if ((replyType === 'videoMessage' && !ownVisual && !ownSound) || (ownType === 'videoMessage' && !replyType)) {
                if (typeof m.mediaSeconds === 'number' && m.mediaSeconds > MAX_VIDEO_SECONDS) {
                    await m.reply('Video untuk stiker maks 10 detik.');
                    return;
                }
            }
            const custom = /\b(custom|pisah)\b/i.test(text);
            if (replyType === 'videoMessage' && !ownVisual && !ownSound) {
                const bytes = await downloadQuoted(m, store);
                if (custom) {
                    setPending(pendingKey(m), { kind: 'visual', bytes, at: Date.now() });
                    await m.reply('Video tersimpan. Sekarang kirim audio maks 30 detik dengan caption .sa.');
                    return;
                }
                await sendStickerAudio(m, bytes, bytes, text, stickerConfig);
                return;
            }
            if (ownType === 'videoMessage' && !replyType) {
                const bytes = (await m.downloadMedia('buffer')).media;
                if (custom) {
                    setPending(pendingKey(m), { kind: 'visual', bytes, at: Date.now() });
                    await m.reply('Video tersimpan. Sekarang kirim audio maks 30 detik dengan caption .sa.');
                    return;
                }
                await sendStickerAudio(m, bytes, bytes, text, stickerConfig);
                return;
            }

            const singleType = ownVisual || ownSound ? ownType : replyType;
            const singleVisual = VISUAL_TYPES.has(singleType);
            const singleSound = SOUND_TYPES.has(singleType) && singleType !== 'videoMessage';
            if (!singleVisual && !singleSound) {
                await m.reply(USAGE);
                return;
            }
            if (singleVisual && singleType === 'videoMessage'
                && typeof m.mediaSeconds === 'number' && m.mediaSeconds > MAX_VIDEO_SECONDS) {
                await m.reply('Video untuk stiker maks 10 detik.');
                return;
            }
            const bytes = ownVisual || ownSound
                ? (await m.downloadMedia('buffer')).media
                : await downloadQuoted(m, store);
            const kind = singleVisual ? 'visual' : 'sound';
            const waiting = takePending(m);
            if (waiting && waiting.kind !== kind) {
                const visualBytes = kind === 'visual' ? bytes : waiting.bytes;
                const soundBytes = kind === 'sound' ? bytes : waiting.bytes;
                await sendStickerAudio(m, visualBytes, soundBytes, text, stickerConfig);
                return;
            }
            setPending(pendingKey(m), { kind, bytes, at: Date.now() });
            await m.reply(kind === 'visual'
                ? 'Gambar tersimpan. Sekarang kirim audio maks 30 detik dengan caption .sa.'
                : 'Audio tersimpan. Sekarang kirim gambar dengan caption .sa.');
        } catch (error) {
            if (error instanceof BotError && error.code === 'no-media') {
                await m.reply(USAGE);
                return;
            }
            throw error;
        }
}
