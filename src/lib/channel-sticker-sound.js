/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { randomBytes } from 'node:crypto';
import { generateWAMessageFromContent } from '@whiskeysockets/baileys';
import { uploadNewsletter } from './newsletter-upload.js';

/**
 * Sound stickers in channels. Baileys 7.2.4 refuses them
 * outright (canCarryStickerSound excludes newsletters, and
 * generateWAMessage throws for a sticker with sound to a
 * channel), while WA Web sends them when
 * sound_stickers_consumption_enabled and
 * sound_stickers_channels_send_enabled are on
 * (WAWebSoundStickerGating.isChannelSoundStickerSendingEnabled).
 * WAWebSendStickerAction uploads the sound first through
 * WAWebUploadChannelStickerSound: an unencrypted
 * newsletter-audio upload whose token is a random filehash
 * (getRandomFilehash), not the sound's own hash, and a missing
 * media handle fails the send instead of dropping the sound.
 * The sticker itself uploads as newsletter-sticker, the two
 * handles combine as "stickerHandle&soundHandle"
 * (WAWebMediaHandleUtils.combineMediaHandles) into the stanza
 * media_id, and the plaintext is the usual future-proof
 * audioStickerMessage wrapper around a stickerMessage carrying
 * an audioMessage with no mediaKey or enc hash
 * (WAWebStickersGenerateStickerMessageProto). Sound packs to
 * channels already work through send-sticker-pack; this is the
 * single-sticker path that was missing.
 */

const MAX_STICKER_AUDIO_BYTES = 1000000;

/**
 * @param {string | null | undefined} first - Sticker media handle.
 * @param {string | null | undefined} second - Sound media handle.
 * @returns {string | null | undefined} Combined handle, WA Web's exact join.
 */
export function combineMediaHandles(first, second) {
    if (first == null || first === '') {
        return second == null || second === '' ? second : `&${second}`;
    }
    return second == null || second === '' ? first : `${first}&${second}`;
}

function detectSoundMimetype(sound) {
    if (sound.toString('latin1', 0, 4) === 'OggS' && sound.subarray(0, 512).includes('OpusHead')) {
        return 'audio/ogg; codecs=opus';
    }
    if (sound.toString('latin1', 4, 8) === 'ftyp') {
        return 'audio/mp4';
    }
    return undefined;
}

/**
 * Upload one sticker sound for a channel with a random token.
 *
 * @param {object} suki - Baileys socket.
 * @param {Buffer} sound - Ogg Opus or MP4/M4A bytes, at most 1 MB.
 * @returns {Promise<{mediaHandle: string, stickerAudio: object}>} Handle and audio fields.
 */
export async function uploadChannelStickerSound(suki, sound) {
    if (!Buffer.isBuffer(sound) || sound.length === 0) {
        throw new Error('sound stiker kosong');
    }
    if (sound.length > MAX_STICKER_AUDIO_BYTES) {
        throw new Error('sound stiker maks 1 MB');
    }
    const mimetype = detectSoundMimetype(sound);
    if (!mimetype) {
        throw new Error('sound stiker harus Ogg Opus atau MP4/M4A');
    }
    const uploaded = await uploadNewsletter(suki, sound, 'audio', mimetype, { randomToken: true });
    if (!uploaded.handle) {
        throw new Error('upload sound channel tidak mengembalikan media handle');
    }
    return {
        mediaHandle: uploaded.handle,
        stickerAudio: {
            directPath: uploaded.directPath,
            fileSha256: uploaded.fileSha256,
            fileLength: uploaded.fileLength,
            mimetype,
        },
    };
}

/**
 * Send one sound sticker to a channel.
 *
 * @param {object} options - Send options.
 * @param {object} options.suki - Baileys socket.
 * @param {string} options.chat - Newsletter JID.
 * @param {Buffer} options.webp - WebP sticker bytes.
 * @param {Buffer} options.sound - Sound bytes, see uploadChannelStickerSound.
 * @param {string} [options.emojis] - Comma-joined emoji tags.
 * @param {object} [options.store] - Bot store, to persist the sent message.
 * @returns {Promise<object>} The sent message.
 */
export async function sendChannelSoundSticker({ suki, chat, webp, sound, emojis, store }) {
    if (!chat?.endsWith('@newsletter')) {
        throw new Error('sound stiker channel hanya untuk JID newsletter');
    }
    const [stickerUpload, soundUpload] = await Promise.all([
        uploadNewsletter(suki, webp, 'sticker', 'image/webp'),
        uploadChannelStickerSound(suki, sound),
    ]);
    const message = generateWAMessageFromContent(chat, {
        audioStickerMessage: {
            message: {
                stickerMessage: {
                    url: stickerUpload.url,
                    directPath: stickerUpload.directPath,
                    fileSha256: stickerUpload.fileSha256,
                    fileLength: stickerUpload.fileLength,
                    mimetype: 'image/webp',
                    isAnimated: webp.includes(Buffer.from('ANIM')),
                    stickerSentTs: Date.now(),
                    ...(emojis ? { emojis } : {}),
                    audioMessage: soundUpload.stickerAudio,
                },
            },
        },
        messageContextInfo: { messageSecret: randomBytes(32) },
    }, { userJid: suki.user.id });
    const mediaHandle = combineMediaHandles(stickerUpload.handle, soundUpload.mediaHandle);
    await suki.relayMessage(chat, message.message, {
        messageId: message.key.id,
        additionalAttributes: {
            type: 'media',
            ...(mediaHandle ? { media_id: mediaHandle } : {}),
        },
    });
    try {
        store?.putMessage?.(message);
    } catch {
        // Persisting the channel post is best-effort.
    }
    return message;
}
