/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import {
    MEDIA_KEYS,
    downloadMediaMessage,
    extractMessageContent,
    getContentType,
    getUrlFromDirectPath,
    isWhatsAppMediaHost,
    prepareWAMessageMedia,
} from '@whiskeysockets/baileys';
import { BotError } from './errors.js';
import { fetchBytes } from './media-helpers.js';
import {
    assertMediaProperties,
    assertPlaintextHash,
    mediaBytesOf,
} from './media-integrity.js';
import {
    assertReceivedSticker,
    stickerDeclaredProblems,
} from './sticker-validate.js';
import { directPathMarkerGuard } from './direct-path-marker-guard.js';
import { decryptMediaWithHkdfFallback } from './media-hkdf-fallback.js';
import { verifyDeclaredFormat } from './declared-format-verify.js';

function isMediaUpload(value) {
    if (Buffer.isBuffer(value)) {
        return true;
    }
    if (value && typeof value === 'object') {
        if (typeof value.url === 'string' || value.url instanceof URL) {
            return true;
        }
        if (value.stream && typeof value.stream.pipe === 'function') {
            return true;
        }
    }
    return false;
}

function mediaBodyOf(message) {
    const content = extractMessageContent(message?.message);
    const type = getContentType(content);
    const body = type ? content[type] : undefined;
    if (!body || typeof body !== 'object') {
        return undefined;
    }
    return { type, body };
}

const HKDF_TYPE_BY_MESSAGE = {
    imageMessage: 'image',
    videoMessage: 'video',
    audioMessage: 'audio',
    documentMessage: 'document',
    stickerMessage: 'sticker',
    extendedTextMessage: 'thumbnail-link',
};

function declaredHashOf({ type, body }) {
    if (body.thumbnailDirectPath && !body.url && type === 'extendedTextMessage') {
        return body.thumbnailSha256;
    }
    return body.fileSha256;
}

function hashingStream(declared) {
    const expected = mediaBytesOf(declared);
    const hash = createHash('sha256');
    return new Transform({
        transform(chunk, _encoding, callback) {
            hash.update(chunk);
            callback(null, chunk);
        },
        final(callback) {
            if (expected?.length && !timingSafeEqual(hash.digest(), expected)) {
                callback(new BotError(
                    'media-plaintext-hash-mismatch',
                    'PLAINTEXT_HASH_MISMATCH: downloaded media does not match the fileSha256 declared in the message',
                ));
                return;
            }
            callback();
        },
    });
}

/**
 * @typedef {object} MediaAdapterOptions
 * @property {import('@whiskeysockets/baileys').WASocket} suki - The Baileys socket.
 * @property {import('pino').Logger} logger
 */

/**
 * @typedef {object} UploadOptions
 * @property {string} [jid] - Destination JID; a newsletter JID selects the separate newsletter media path.
 * @property {number} [mediaUploadTimeoutMs] - Per-upload host timeout; Baileys' default is 60 seconds.
 */

/**
 * @typedef {object} MediaAdapter
 * @property {(message: import('@whiskeysockets/baileys').WAMessage, type?: 'buffer' | 'stream', options?: object) => Promise<Buffer | import('node:stream').Readable>} download - Download message media, re-requesting once from the phone when expired. Declared media properties are validated and the plaintext hash is enforced unless `options.verifyHash` is false (diagnostics such as .mediahash); range downloads cannot be hash-checked and skip enforcement.
 * @property {(mediaMessage: import('@whiskeysockets/baileys').AnyMediaMessageContent, options?: UploadOptions) => Promise<import('@whiskeysockets/baileys').proto.Message>} upload - Encrypt and upload media; accepts a Buffer, `{ url }`, or `{ stream }`.
 */

/**
 * Create the media pipeline. Download re-requests expired media
 * from the phone once through the socket's media-update path
 * before failing. Media properties are validated before any
 * fetch, Baileys' trailing-MAC check is surfaced as
 * HMAC_MISMATCH, and the declared plaintext hash is enforced
 * after decrypt; unencrypted newsletter media (no mediaKey) is
 * fetched plain, where that hash is the only integrity check.
 * Upload encrypts and uploads through Baileys' own preparation
 * path with the socket's uploader; thumbnail, duration, and
 * waveform computation use the system ffmpeg binary, and no
 * media-processing dependency is added.
 *
 * @param {MediaAdapterOptions} options - Socket and logger.
 * @returns {MediaAdapter} The media pipeline.
 */
export function createMediaAdapter(options) {
    const { suki, logger } = options;
    if (!suki) {
        throw new BotError('missing-socket', 'createMediaAdapter requires a socket');
    }

    const log = logger.child({ module: 'media' });

    function warnFormatMismatch(body, bytes) {
        if (!Buffer.isBuffer(bytes) || !body?.mimetype) {
            return;
        }
        const verdict = verifyDeclaredFormat({
            declaredMimetype: body.mimetype,
            bytes: bytes.subarray(0, 512),
        });
        if (verdict.verdict === 'mismatch') {
            log.warn({
                declared: verdict.declared,
                detected: verdict.detected?.mimetype,
                container: verdict.detected?.container,
            }, 'media declared format does not match container magic');
        }
    }

    async function downloadPlain(body, downloadOptions) {
        let url;
        if (body.directPath) {
            url = getUrlFromDirectPath(body.directPath, downloadOptions.host);
        } else if (body.url) {
            const parsed = new URL(body.url);
            if (parsed.protocol !== 'https:' || !isWhatsAppMediaHost(parsed.hostname)) {
                throw new BotError('media-invalid-url', 'Plain media URL is not on a WhatsApp media host');
            }
            url = parsed.toString();
        } else {
            throw new BotError('media-no-path', 'Media message carries no directPath or url');
        }
        return fetchBytes(url, {});
    }

    async function download(message, type = 'buffer', downloadOptions = {}) {
        if (type !== 'buffer' && type !== 'stream') {
            throw new BotError('download-type', "download type must be 'buffer' or 'stream'");
        }
        const { verifyHash = true, skipStickerValidation = false, ...baileysOptions } = downloadOptions;
        const found = mediaBodyOf(message);
        if (found) {
            const marker = directPathMarkerGuard(found.body);
            if (marker.placeholder) {
                throw new BotError(
                    'media-placeholder-path',
                    'Media upload is not ready yet (placeholder directPath); re-request it instead of downloading',
                );
            }
            assertMediaProperties(found.body);
        }
        const isSticker = found?.type === 'stickerMessage' && !skipStickerValidation
            && !(baileysOptions.startByte || baileysOptions.endByte);
        if (isSticker) {
            const declared = stickerDeclaredProblems(found.body);
            if (declared.length > 0) {
                throw new BotError('sticker-invalid', `Sticker rejected: ${declared.join('; ')}`);
            }
        }
        const isPartial = Boolean(baileysOptions.startByte || baileysOptions.endByte);
        if (isPartial && verifyHash) {
            log.warn('range media download skips plaintext hash enforcement');
        }
        const enforce = verifyHash && !isPartial && found !== undefined;
        const declared = enforce ? declaredHashOf(found) : undefined;

        const plainTypes = ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage'];
        if (found && plainTypes.includes(found.type) && !mediaBytesOf(found.body.mediaKey)
            && (found.body.directPath || found.body.url)) {
            const bytes = await downloadPlain(found.body, baileysOptions);
            if (enforce) {
                assertPlaintextHash(bytes, declared);
            }
            if (isSticker) {
                assertReceivedSticker(bytes, { body: found.body });
            }
            warnFormatMismatch(found.body, bytes);
            if (type === 'buffer') {
                return bytes;
            }
            return Readable.from([bytes]);
        }

        let result;
        try {
            result = await downloadMediaMessage(message, type, baileysOptions, {
                logger: log,
                reuploadRequest: (expired) => suki.updateMediaMessage(expired),
            });
        } catch (error) {
            if (/MAC mismatch/i.test(error?.message ?? '')
                && type === 'buffer' && !isPartial && found
                && mediaBytesOf(found.body.mediaKey)?.length === 32
                && (found.body.directPath || found.body.url)) {
                try {
                    const encrypted = await downloadPlain(found.body, baileysOptions);
                    const recovered = await decryptMediaWithHkdfFallback({
                        mediaKey: mediaBytesOf(found.body.mediaKey),
                        encrypted,
                        type: HKDF_TYPE_BY_MESSAGE[found.type] ?? 'image',
                        expectedSha256: mediaBytesOf(declared),
                    });
                    log.warn({
                        infoUsed: recovered.infoUsed,
                        tried: recovered.tried,
                    }, 'media recovered through alternative HKDF domain');
                    result = recovered.plaintext;
                } catch {
                    throw new BotError(
                        'media-hmac-mismatch',
                        'HMAC_MISMATCH: media ciphertext does not match its trailing MAC',
                        { cause: error },
                    );
                }
            } else if (/MAC mismatch/i.test(error?.message ?? '')) {
                throw new BotError(
                    'media-hmac-mismatch',
                    'HMAC_MISMATCH: media ciphertext does not match its trailing MAC',
                    { cause: error },
                );
            } else {
                throw error;
            }
        }
        if (type === 'buffer') {
            if (enforce && mediaBytesOf(declared)?.length) {
                assertPlaintextHash(result, declared);
            }
            if (isSticker) {
                assertReceivedSticker(result, { body: found.body });
            }
            warnFormatMismatch(found?.body, result);
            return result;
        }
        if (!enforce || !mediaBytesOf(declared)?.length) {
            return result;
        }
        return result.pipe(hashingStream(declared));
    }

    async function upload(mediaMessage, uploadOptions = {}) {
        const present = MEDIA_KEYS.filter((key) => key in Object(mediaMessage));
        if (present.length !== 1) {
            throw new BotError('upload-media-key', 'upload requires exactly one media key');
        }
        if (!isMediaUpload(mediaMessage[present[0]])) {
            throw new BotError('upload-media-shape', 'media must be a Buffer, { url }, or { stream }');
        }
        if (Buffer.isBuffer(mediaMessage[present[0]])) {
            warnFormatMismatch(mediaMessage, mediaMessage[present[0]]);
        }
        return prepareWAMessageMedia(mediaMessage, {
            logger: log,
            upload: (filePath, uploadOptions_) => suki.waUploadToServer(filePath, uploadOptions_),
            jid: uploadOptions.jid,
            mediaUploadTimeoutMs: uploadOptions.mediaUploadTimeoutMs,
        });
    }

    return { download, upload };
}
