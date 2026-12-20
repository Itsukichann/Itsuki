/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { crc32 } from 'node:zlib';
import { encryptedStream, generateWAMessageFromContent } from '@whiskeysockets/baileys';
import { uploadNewsletter } from './newsletter-upload.js';
import { buildStrictExif, injectExif } from './sticker-exif.js';

const MAX_STICKER_SOUND_BYTES = 1024 * 1024;

/**
 * Validate a sticker-pack sound the way WA Web's receive side
 * does (WAWebStickerSoundClipCheck): size cap plus container
 * sniff matching the declared opus mimetype.
 *
 * @param {Buffer} sound - Sound bytes.
 * @returns {string | undefined} Drop reason, or undefined when valid.
 */
export function stickerSoundDropReason(sound) {
    if (!Buffer.isBuffer(sound) || sound.length === 0) {
        return 'empty';
    }
    if (sound.length > MAX_STICKER_SOUND_BYTES) {
        return 'size';
    }
    const isOgg = sound.subarray(0, 4).toString('ascii') === 'OggS';
    const isMp4 = sound.subarray(4, 8).toString('ascii') === 'ftyp';
    if (!isOgg && !isMp4) {
        return 'mimetype';
    }
    return undefined;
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
 * @param {Buffer} options.trayIcon - Tray icon bytes, PNG or WebP.
 * @param {Buffer} [options.thumbnail] - Pack cover thumbnail bytes.
 * @param {number} [options.thumbnailWidth] - Thumbnail width in pixels.
 * @param {number} [options.thumbnailHeight] - Thumbnail height in pixels.
 * @param {boolean} [options.forceHandBuilt] - Skip the native Baileys
 * pack path, whose generated preview cannot be overridden, so the
 * supplied tray icon and thumbnail are the ones sent.
 * @param {object} [options.quoted] - Message to quote.
 * @returns {Promise<object>} The sent message.
 */
export async function sendStickerPack({ suki, chat, name, publisher = 'Itsukichan', stickers, trayIcon, thumbnail, thumbnailWidth = 252, thumbnailHeight = 252, forceHandBuilt = false, quoted, store }) {
    publisher = publisher || 'Itsukichan';
    if (chat.endsWith('@newsletter')) {
        quoted = undefined;
    }
    const hasSoundInput = stickers.some((sticker) => !Buffer.isBuffer(sticker) && sticker.sound);
    if (!forceHandBuilt && !hasSoundInput && !chat.endsWith('@newsletter')) {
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
    const entries = normalized.map(({ webp, sound }) => {
        const validSound = sound && !stickerSoundDropReason(sound) ? sound : undefined;
        const soundSha256 = validSound
            ? createHash('sha256').update(validSound).digest('base64')
            : undefined;
        // WA Web attaches a pack sound only when the sticker
        // WebP metadata itself carries sound-sha256 matching
        // audio.fileSha256 (WAWebAttachStickerPackSounds).
        const data = validSound
            ? injectExif(webp, buildStrictExif(name, publisher, { 'sound-sha256': soundSha256 }))
            : webp;
        return {
            name: `${createHash('sha256').update(data).digest('base64').replace(/\//g, '-')}.webp`,
            data,
            sound: validSound,
            soundSha256,
            soundName: validSound ? `${soundSha256.replace(/\//g, '-')}.opus` : undefined,
        };
    }).filter((entry) => {
        const key = `${entry.name}\n${entry.soundName ?? ''}`;
        if (seen.has(key)) {
            return false;
        }
        seen.add(key);
        return true;
    });
    const trayIconFileName = `${packId}.${trayIcon.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png' : 'webp'}`;
    const zipNames = new Set();
    const zipEntries = entries.flatMap((entry) => entry.sound
        ? [entry, { name: entry.soundName, data: entry.sound }]
        : [entry]).filter((entry) => {
        if (zipNames.has(entry.name)) {
            return false;
        }
        zipNames.add(entry.name);
        return true;
    });
    const zip = buildZip([...zipEntries, { name: trayIconFileName, data: trayIcon }]);
    const isNewsletter = chat.endsWith('@newsletter');
    let mediaKey;
    let fileSha256;
    let fileEncSha256;
    let directPath;
    if (isNewsletter) {
        const uploaded = await uploadNewsletter(suki, zip, 'sticker-pack', 'application/zip');
        directPath = uploaded.directPath;
        fileSha256 = uploaded.fileSha256;
    }
    let thumbnailFields = {};
    if (!isNewsletter) {
        const encrypted = await encryptedStream(zip, 'sticker-pack', {});
        mediaKey = encrypted.mediaKey;
        fileSha256 = encrypted.fileSha256;
        fileEncSha256 = encrypted.fileEncSha256;
        const thumb = thumbnail
            ? await encryptedStream(thumbnail, 'thumbnail-sticker-pack', { mediaKey })
            : null;
        try {
            const [packUpload, thumbUpload] = await Promise.all([
                suki.waUploadToServer(encrypted.encFilePath, {
                    mediaType: 'sticker-pack',
                    fileEncSha256B64: fileEncSha256.toString('base64'),
                }),
                thumb
                    ? suki.waUploadToServer(thumb.encFilePath, {
                        mediaType: 'thumbnail-sticker-pack',
                        fileEncSha256B64: thumb.fileEncSha256.toString('base64'),
                    })
                    : Promise.resolve(null),
            ]);
            directPath = packUpload.directPath;
            if (thumb && thumbUpload?.directPath) {
                thumbnailFields = {
                    thumbnailDirectPath: thumbUpload.directPath,
                    thumbnailSha256: thumb.fileSha256,
                    thumbnailEncSha256: thumb.fileEncSha256,
                    thumbnailHeight,
                    thumbnailWidth,
                    imageDataHash: createHash('sha256').update(thumbnail).digest('base64'),
                };
            }
        } finally {
            await Promise.all([
                unlink(encrypted.encFilePath).catch(() => {}),
                thumb ? unlink(thumb.encFilePath).catch(() => {}) : Promise.resolve(),
            ]);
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
                        fileSha256: Buffer.from(entry.soundSha256, 'base64'),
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
