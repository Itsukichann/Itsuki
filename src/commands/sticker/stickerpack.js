/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { downloadContentFromMessage, downloadMediaMessage } from '@whiskeysockets/baileys';
import { makeJpegThumbnail } from '../../lib/image.js';
import { loadPackThumbnail } from '../../lib/pack-thumbnail.js';
import { sendStickerPack } from '../../lib/send-sticker-pack.js';
import { convertToWebp, stampSticker } from '../../lib/sticker-media.js';

const MIN_STICKERS = 3;
const MAX_STICKERS = 30;
const PENDING_TTL_MS = 30 * 60 * 1000;
const VISUAL_TYPES = new Set(['imageMessage', 'stickerMessage', 'videoMessage', 'audioStickerMessage']);

const USAGE = 'Reply album dengan .spack untuk memasukkan semua fotonya, atau kirim gambar caption .spack satu per satu, minimal 3. Lalu .spack nama pack untuk mengirim. .spack batal untuk mengosongkan.';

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


function albumChildren(m, store) {
    if (quotedType(m) !== 'albumMessage' || !m.quoted?.key?.id) {
        return null;
    }
    const children = (store?.listMessages(m.chat, 200) ?? [])
        .filter((child) => child.message?.messageContextInfo?.messageAssociation?.parentMessageKey?.id === m.quoted.key.id
            && (child.message.imageMessage || child.message.videoMessage))
        .reverse();
    return children;
}

export default {
    name: 'stickerpack',
    aliases: ['spack'],
    description: 'Buat dan kirim sticker pack dari gambar bertahap',
    category: 'sticker',
    cooldown: 3000,
    async run(m, runtime) {
        sweepPending();
        const { suki, text = '', store, sticker: stickerConfig } = runtime ?? {};
        const arg = (text ?? '').trim();
        if (arg.toLowerCase() === 'batal') {
            pending.delete(pendingKey(m));
            await m.reply('Daftar pack dikosongkan.');
            return;
        }
        const children = albumChildren(m, store);
        if (children) {
            if (children.length === 0) {
                await m.reply('Foto album ini tidak ketemu di store. Kirim albumnya lagi, lalu reply dengan .spack.');
                return;
            }
            const entry = getPending(m) ?? { stickers: [], at: Date.now() };
            const room = MAX_STICKERS - entry.stickers.length;
            if (room <= 0) {
                await m.reply(`Pack maks ${MAX_STICKERS} stiker. Kirim dengan .spack nama pack.`);
                return;
            }
            await m.react('🕒').catch(() => {});
            let added = 0;
            try {
                const batch = children.slice(0, room);
                const converted = new Array(batch.length).fill(null);
                let next = 0;
                const worker = async () => {
                    while (next < batch.length) {
                        const index = next++;
                        const media = await downloadMediaMessage(batch[index], 'buffer', {}).catch(() => null);
                        if (media) {
                            converted[index] = await convertToWebp(media).catch(() => null);
                        }
                    }
                };
                await Promise.all(Array.from({ length: Math.min(4, batch.length) }, worker));
                for (const sticker of converted) {
                    if (sticker) {
                        entry.stickers.push(sticker);
                        added += 1;
                    }
                }
            } finally {
                await m.react('').catch(() => {});
            }
            entry.at = Date.now();
            setPending(pendingKey(m), entry);
            if (!arg) {
                await m.reply(`${added} foto album masuk, total ${entry.stickers.length} stiker. ${entry.stickers.length < MIN_STICKERS ? `Minimal ${MIN_STICKERS}.` : 'Kirim pack dengan .spack nama pack.'}`);
                return;
            }
        }
        const visual = children ? null : await downloadVisual(m, store).catch(() => null);
        if (visual) {
            const entry = getPending(m) ?? { stickers: [], at: Date.now() };
            if (entry.stickers.length >= MAX_STICKERS) {
                await m.reply(`Pack maks ${MAX_STICKERS} stiker. Kirim dengan .spack nama pack.`);
                return;
            }
            entry.stickers.push(visual?.webp ? visual : await convertToWebp(visual));
            entry.at = Date.now();
            setPending(pendingKey(m), entry);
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
            const thumbnail = await loadPackThumbnail()
                .catch(() => makeJpegThumbnail(first?.webp ?? first, 252).catch(() => undefined));
            const stamped = entry.stickers.map((sticker) => Buffer.isBuffer(sticker)
                ? stampSticker(sticker, '', stickerConfig)
                : { ...sticker, webp: stampSticker(sticker.webp, '', stickerConfig) });
            const quoted = chat === m.chat && !chat.endsWith('@newsletter') ? m.message : undefined;
            await sendStickerPack({ suki, chat, name, publisher, stickers: stamped, trayIcon, thumbnail, thumbnailWidth: 252, thumbnailHeight: 252, forceHandBuilt: true, quoted, store });
        } finally {
            await m.react('').catch(() => {});
        }
    },
};
