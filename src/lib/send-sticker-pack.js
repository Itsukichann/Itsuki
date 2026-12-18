/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { encryptedStream, generateWAMessageFromContent } from '@whiskeysockets/baileys';
import { uploadNewsletter } from './newsletter-upload.js';

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    return c >>> 0;
});

function crc32(buffer) {
    let crc = 0xffffffff;
    for (const byte of buffer) {
        crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Build an uncompressed ZIP archive from name/buffer entries.
 *
 * @param {{name: string, data: Buffer}[]} entries - Files to store.
 * @returns {Buffer} The ZIP bytes.
 */
export function buildZip(entries) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const { name, data } of entries) {
        const nameBytes = Buffer.from(name);
        const crc = crc32(data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBytes.length, 26);
        locals.push(local, nameBytes, data);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0x0800, 8);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(nameBytes.length, 28);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, nameBytes);
        offset += 30 + nameBytes.length + data.length;
    }
    const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, ...centrals, end]);
}



/**
 * Send a sticker pack built from WebP stickers and a tray icon.
 *
 * @param {object} options - Send options.
 * @param {object} options.suki - Baileys socket.
 * @param {string} options.chat - Destination JID.
 * @param {string} options.name - Pack name.
 * @param {string} [options.publisher] - Pack publisher.
 * @param {Buffer[]} options.stickers - WebP sticker bytes.
 * @param {Buffer} options.trayIcon - PNG tray icon bytes.
 * @param {object} [options.quoted] - Message to quote.
 * @returns {Promise<object>} The sent message.
 */
export async function sendStickerPack({ suki, chat, name, publisher = 'Itsukichan', stickers, trayIcon, thumbnail, quoted, store }) {
    publisher = publisher || 'Itsukichan';
    if (chat.endsWith('@newsletter')) {
        quoted = undefined;
    }
    const hasSoundInput = stickers.some((sticker) => !Buffer.isBuffer(sticker) && sticker.sound);
    if (!hasSoundInput && !chat.endsWith('@newsletter')) {
        const message = await suki.sendMessage(chat, {
            stickerPack: {
                name,
                publisher,
                cover: thumbnail ?? trayIcon,
                stickers: stickers.map((sticker) => ({
                    data: Buffer.isBuffer(sticker) ? sticker : sticker.webp,
                    emojis: ['✨'],
                })),
            },
        }, { quoted });
        store?.putMessage?.(message);
        return message;
    }
    const packId = randomUUID();
    const normalized = stickers.map((sticker) => Buffer.isBuffer(sticker) ? { webp: sticker } : sticker);
    const seen = new Set();
    const entries = normalized.map(({ webp, sound }) => ({
        name: `${createHash('sha256').update(webp).digest('base64').replace(/\//g, '-')}.webp`,
        data: webp,
        sound,
        soundName: sound ? `${createHash('sha256').update(sound).digest('base64').replace(/\//g, '-')}.opus` : undefined,
    })).filter((entry) => {
        if (seen.has(entry.name)) {
            return false;
        }
        seen.add(entry.name);
        return true;
    });
    const trayIconFileName = `${packId}.webp`;
    const zip = buildZip([
        ...entries.flatMap((entry) => entry.sound
            ? [entry, { name: entry.soundName, data: entry.sound }]
            : [entry]),
        { name: trayIconFileName, data: trayIcon },
    ]);
    const isNewsletter = chat.endsWith('@newsletter');
    let mediaKey;
    let fileSha256;
    let fileEncSha256;
    let directPath;
    if (isNewsletter) {
        const uploaded = await uploadNewsletter(suki, zip, 'sticker-pack', 'application/zip');
        directPath = uploaded.directPath;
        fileSha256 = uploaded.fileSha256;
    } else {
        const encrypted = await encryptedStream(zip, 'sticker-pack', {});
        mediaKey = encrypted.mediaKey;
        fileSha256 = encrypted.fileSha256;
        fileEncSha256 = encrypted.fileEncSha256;
        try {
            ({ directPath } = await suki.waUploadToServer(encrypted.encFilePath, {
                mediaType: 'sticker-pack',
                fileEncSha256B64: fileEncSha256.toString('base64'),
            }));
        } finally {
            await unlink(encrypted.encFilePath).catch(() => {});
        }
    }
    let thumbnailFields = {};
    if (thumbnail && !isNewsletter) {
        const thumb = await encryptedStream(thumbnail, 'thumbnail-sticker-pack', { mediaKey });
        try {
            const { directPath: thumbnailDirectPath } = await suki.waUploadToServer(thumb.encFilePath, {
                mediaType: 'thumbnail-sticker-pack',
                fileEncSha256B64: thumb.fileEncSha256.toString('base64'),
            });
            thumbnailFields = {
                thumbnailDirectPath,
                thumbnailSha256: thumb.fileSha256,
                thumbnailEncSha256: thumb.fileEncSha256,
                thumbnailHeight: 252,
                thumbnailWidth: 252,
                imageDataHash: createHash('sha256').update(thumbnail).digest('base64'),
            };
        } finally {
            await unlink(thumb.encFilePath).catch(() => {});
        }
    }
    const hasSound = entries.some((entry) => entry.sound);
    const packContent = {
        stickerPackMessage: {
            stickerPackId: packId,
            name,
            publisher,
            stickers: entries.map((entry, index) => ({
                fileName: entry.name,
                isAnimated: entries[index].data.includes(Buffer.from('ANIM')),
                accessibilityLabel: '‎',
                emojis: ['✨'],
                isLottie: false,
                mimetype: 'image/webp',
                ...(entry.sound ? {
                    audio: {
                        fileName: entry.soundName,
                        fileSha256: createHash('sha256').update(entry.sound).digest(),
                        mimetype: 'audio/ogg; codecs=opus',
                    },
                } : {}),
            })),
            fileLength: isNewsletter ? zip.length : zip.length + 26,
            fileSha256,
            fileEncSha256,
            mediaKey,
            directPath,
            mediaKeyTimestamp: Math.floor(Date.now() / 1000),
            trayIconFileName,
            stickerPackSize: zip.length,
            stickerPackOrigin: 'USER_CREATED',
            ...thumbnailFields,
        },
    };
    const message = generateWAMessageFromContent(chat, {
        ...(hasSound ? { audioStickerPackMessage: { message: packContent } } : packContent),
        messageContextInfo: { messageSecret: randomBytes(32) },
    }, { userJid: suki.user.id, quoted });
    await suki.relayMessage(chat, message.message, { messageId: message.key.id, additionalAttributes: { type: 'media' } });
    store?.putMessage?.(message);
    return message;
}
