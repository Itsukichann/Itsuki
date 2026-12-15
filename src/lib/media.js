/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    MEDIA_KEYS,
    downloadMediaMessage,
    prepareWAMessageMedia,
} from '@whiskeysockets/baileys';
import { BotError } from './errors.js';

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
 * @property {(message: import('@whiskeysockets/baileys').WAMessage, type?: 'buffer' | 'stream', options?: object) => Promise<Buffer | import('node:stream').Readable>} download - Download message media, re-requesting once from the phone when expired.
 * @property {(mediaMessage: import('@whiskeysockets/baileys').AnyMediaMessageContent, options?: UploadOptions) => Promise<import('@whiskeysockets/baileys').proto.Message>} upload - Encrypt and upload media; accepts a Buffer, `{ url }`, or `{ stream }`.
 */

/**
 * Create the media pipeline. Download re-requests expired media
 * from the phone once through the socket's media-update path
 * before failing. Upload encrypts and uploads through Baileys'
 * own preparation path with the socket's uploader; thumbnail,
 * duration, and waveform computation use the system ffmpeg
 * binary, and no media-processing dependency is added.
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

    async function download(message, type = 'buffer', downloadOptions = {}) {
        if (type !== 'buffer' && type !== 'stream') {
            throw new BotError('download-type', "download type must be 'buffer' or 'stream'");
        }
        return downloadMediaMessage(message, type, downloadOptions, {
            logger: log,
            reuploadRequest: (expired) => suki.updateMediaMessage(expired),
        });
    }

    async function upload(mediaMessage, uploadOptions = {}) {
        const present = MEDIA_KEYS.filter((key) => key in Object(mediaMessage));
        if (present.length !== 1) {
            throw new BotError('upload-media-key', 'upload requires exactly one media key');
        }
        if (!isMediaUpload(mediaMessage[present[0]])) {
            throw new BotError('upload-media-shape', 'media must be a Buffer, { url }, or { stream }');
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
