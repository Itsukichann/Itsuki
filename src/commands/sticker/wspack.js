/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';
import { downloadContentFromMessage } from '@whiskeysockets/baileys';
import { makeJpegThumbnail } from '../../lib/image.js';
import { loadPackThumbnail } from '../../lib/pack-thumbnail.js';
import { loadScraper } from '../../scrapers/index.js';
import { sendStickerPack } from '../../lib/send-sticker-pack.js';

const USAGE = 'Pack stiker resmi WhatsApp. .wspack untuk daftar, .wspack <id/nomor> untuk kirim pack-nya, termasuk suara bila pack-nya punya.';

async function downloadBytes(content, type) {
    const stream = await downloadContentFromMessage(content, type, {});
    const chunks = [];
    for await (const chunk of stream) {
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

function hashMatches(bytes, expectedBase64) {
    if (!bytes || !expectedBase64) {
        return false;
    }
    return createHash('sha256').update(bytes).digest('base64') === expectedBase64;
}

export default {
    name: 'wspack',
    aliases: ['wapack'],
    description: 'Kirim sticker pack resmi WhatsApp, termasuk suara bila ada',
    category: 'sticker',
    cooldown: 5000,
    async run(m, runtime) {
        const { suki, text = '', store } = runtime ?? {};
        const arg = (text ?? '').trim();
        const wasticker = await loadScraper('wasticker');
        if (!arg) {
            const packs = await wasticker.listPacks();
            const lines = packs.map((pack, index) => `${index + 1}. ${pack.name} (${pack.id})`);
            await m.reply(`Pack resmi (${packs.length}):\n${lines.join('\n')}\n\n${USAGE}`);
            return;
        }
        await m.react('🕒').catch(() => {});
        try {
            let id = arg;
            if (/^\d+$/.test(arg)) {
                const packs = await wasticker.listPacks();
                id = packs[Number(arg) - 1]?.id;
                if (!id) {
                    await m.reply(`Nomor pack di luar daftar 1-${packs.length}.`);
                    return;
                }
            }
            const pack = await wasticker.fetchPack(id);
            const coverPromise = wasticker.fetchCover(pack).catch(() => null);
            const batch = pack.stickers.slice(0, 30);
            const downloaded = new Array(batch.length).fill(null);
            let hashDropped = 0;
            let next = 0;
            const worker = async () => {
                while (next < batch.length) {
                    const index = next++;
                    const sticker = batch[index];
                    const [webp, sound] = await Promise.all([
                        downloadBytes(sticker, 'sticker').catch(() => null),
                        sticker.sound
                            ? downloadBytes(sticker.sound, 'audio').catch(() => null)
                            : Promise.resolve(null),
                    ]);
                    if (webp && !hashMatches(webp, sticker.fileSha256)) {
                        hashDropped += 1;
                        continue;
                    }
                    if (webp) {
                        const validSound = sound && hashMatches(sound, sticker.sound?.fileSha256)
                            ? sound
                            : null;
                        if (sound && !validSound) {
                            hashDropped += 1;
                        }
                        downloaded[index] = validSound ? { webp, sound: validSound } : webp;
                    }
                }
            };
            await Promise.all(Array.from({ length: Math.min(4, batch.length) }, worker));
            const stickers = downloaded.filter(Boolean);
            const sounds = stickers.filter((sticker) => sticker?.sound).length;
            if (stickers.length < 3) {
                await m.reply('Stiker pack ini gagal diunduh.');
                return;
            }
            const webps = stickers.map((sticker) => sticker?.webp ?? sticker);
            const cover = await coverPromise;
            const thumbnail = await loadPackThumbnail()
                .catch(() => makeJpegThumbnail(webps[0], 252).catch(() => undefined));
            const thumbnailSize = 252;
            const trayIcon = cover?.tray ?? thumbnail ?? webps[0];
            const quoted = m.chat.endsWith('@newsletter') ? undefined : m.message;
            await sendStickerPack({
                suki,
                chat: m.chat,
                name: pack.name,
                publisher: pack.publisher,
                stickers,
                trayIcon,
                thumbnail,
                thumbnailWidth: thumbnailSize,
                thumbnailHeight: thumbnailSize,
                forceHandBuilt: true,
                quoted,
                store,
            });
            if (sounds === 0) {
                await m.reply('Pack terkirim tanpa suara: store belum menyajikan supplement sound untuk pack ini.');
            }
            if (hashDropped > 0) {
                await m.reply(`${hashDropped} berkas pack dibuang karena sha256 unduhannya tidak cocok dengan hash store.`);
            }
        } finally {
            await m.react('').catch(() => {});
        }
    },
};
