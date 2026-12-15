/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { downloadContentFromMessage, downloadMediaMessage } from '@whiskeysockets/baileys';
import { makeJpegThumbnail } from '../../lib/image.js';
import { sendStickerPack } from '../../lib/send-sticker-pack.js';
import { convertToWebp } from '../../lib/sticker-media.js';

const MIN_STICKERS = 3;
const MAX_STICKERS = 30;
const PENDING_TTL_MS = 30 * 60 * 1000;
const VISUAL_TYPES = new Set(['imageMessage', 'stickerMessage', 'videoMessage', 'audioStickerMessage']);

const USAGE = 'Kirim gambar caption .spack satu per satu, minimal 3. Lalu .spack nama pack untuk mengirim. .spack batal untuk mengosongkan.';

const pending = new Map();

function pendingKey(m) {
    return `${m.chat}:${m.sender ?? m.senderLid ?? ''}`;
}

function getPending(m) {
    const key = pendingKey(m);
    const entry = pending.get(key);
    if (entry && Date.now() - entry.at > PENDING_TTL_MS) {
        pending.delete(key);
        return null;
    }
    return entry ?? null;
}

function quotedType(m) {
    const message = m.quoted?.message;
    if (!message) {
        return undefined;
    }
    return Object.keys(message).find((key) => key.endsWith('Message'));
}

async function downloadBytes(content, type) {
    const stream = await downloadContentFromMessage(content, type, {});
    const chunks = [];
    for await (const chunk of stream) {
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

async function downloadVisual(m, store) {
    const own = VISUAL_TYPES.has(m.type);
    const quoted = !own && VISUAL_TYPES.has(quotedType(m));
    if (!own && !quoted) {
        return null;
    }
    const content = own
        ? store?.getMessage(m.key)
        : store?.getMessage(m.quoted.key) ?? m.quoted.message;
    const audioSticker = content?.audioStickerMessage?.message?.stickerMessage;
    if (audioSticker?.audioMessage) {
        const [webp, sound] = await Promise.all([
            downloadBytes(audioSticker, 'sticker'),
            downloadBytes(audioSticker.audioMessage, 'audio'),
        ]);
        return { webp, sound };
    }
    if (own) {
        const { media } = await m.downloadMedia();
        return media;
    }
    return downloadMediaMessage({ key: m.quoted.key, message: content }, 'buffer', {});
}


export default {
    name: 'stickerpack',
    aliases: ['spack'],
    description: 'Buat dan kirim sticker pack dari gambar bertahap',
    category: 'sticker',
    cooldown: 3000,
    async run(m, runtime) {
        const { suki, text = '', store } = runtime ?? {};
        const arg = (text ?? '').trim();
        if (arg.toLowerCase() === 'batal') {
            pending.delete(pendingKey(m));
            await m.reply('Daftar pack dikosongkan.');
            return;
        }
        const visual = await downloadVisual(m, store).catch(() => null);
        if (visual) {
            const entry = getPending(m) ?? { stickers: [], at: Date.now() };
            if (entry.stickers.length >= MAX_STICKERS) {
                await m.reply(`Pack maks ${MAX_STICKERS} stiker. Kirim dengan .spack nama pack.`);
                return;
            }
            entry.stickers.push(visual?.webp ? visual : await convertToWebp(visual));
            entry.at = Date.now();
            pending.set(pendingKey(m), entry);
            await m.reply(`Stiker ${entry.stickers.length} masuk. ${entry.stickers.length < MIN_STICKERS ? `Minimal ${MIN_STICKERS}, kirim lagi caption .spack.` : 'Kirim pack dengan .spack nama pack.'}`);
            return;
        }
        if (!arg) {
            await m.reply(USAGE);
            return;
        }
        const entry = getPending(m);
        if (!entry || entry.stickers.length < MIN_STICKERS) {
            await m.reply(`Pack butuh minimal ${MIN_STICKERS} stiker. Kirim gambar caption .spack dulu.`);
            return;
        }
        const [namePart, destination] = arg.split('>').map((part) => part.trim());
        const [name, publisher = ''] = namePart.split('|').map((part) => part.trim());
        const chat = destination && /@(newsletter|g\.us|s\.whatsapp\.net)$/.test(destination) ? destination : m.chat;
        pending.delete(pendingKey(m));
        await m.react('🕒').catch(() => {});
        try {
            const trayIcon = entry.stickers[0]?.webp ?? entry.stickers[0];
            const first = entry.stickers[0];
            const thumbnail = await makeJpegThumbnail(first?.webp ?? first, 252);
            await sendStickerPack({ suki, chat, name, publisher, stickers: entry.stickers, trayIcon, thumbnail, store });
        } finally {
            await m.react('').catch(() => {});
        }
    },
};
