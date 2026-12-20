/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import crypto from 'node:crypto';

import {
    NEWSLETTER_MEDIA_TYPES,
    buildNewsletterUploadUrl,
    parseNewsletterUploadResponse,
} from './newsletter-media-types.js';

const NEWSLETTER_MEDIA_UPLOAD_PATHS = Object.fromEntries(
    Object.entries(NEWSLETTER_MEDIA_TYPES).map(([kind, entry]) => [kind, entry.path]),
);

const MEDIA_UPLOAD_ID_MAX = 281474976710655;

function toUploadMedia(media) {
    if (media instanceof ArrayBuffer) {
        return new Uint8Array(media);
    }
    return media;
}

function toBase64UrlSafe(bytes) {
    return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function sha256(data) {
    return crypto.createHash('sha256').update(data).digest();
}

function generateMediaUploadId() {
    return crypto.randomInt(0, MEDIA_UPLOAD_ID_MAX).toString(10);
}

/**
 * WA Web's getRandomFilehash (WAMediaCalculateFilehash): the
 * SHA-256 of 20 random bytes, used as the upload token when the
 * token must not be the file hash itself, as in
 * WAWebUploadChannelStickerSound. The upload path segment stays
 * the real file hash; only the token query value is random.
 *
 * @returns {string} Base64url token, same shape as a file hash token.
 */
export function randomFilehashToken() {
    return toBase64UrlSafe(sha256(crypto.randomBytes(20)));
}

/**
 * @typedef {object} MediaConnection
 * @property {string} auth - Media-connection auth token from the socket.
 * @property {Array<{ hostname?: string }>} hosts - Upload hosts from the socket.
 */

/**
 * Read media bytes and their SHA-256 from a buffer, an ArrayBuffer,
 * or an HTTP(S) URL. Anything else is rejected.
 *
 * @param {Buffer | Uint8Array | ArrayBuffer | string} media - Media source.
 * @returns {Promise<{ fileSha256: Buffer, byteLength: number, body: Uint8Array }>} Bytes, hash, and length.
 */
export async function preparePlaintextUploadSource(media) {
    media = toUploadMedia(media);
    if (media instanceof Uint8Array) {
        return {
            fileSha256: sha256(media),
            byteLength: media.byteLength,
            body: media,
        };
    }
    if (typeof media === 'string' && /^https?:\/\//i.test(media)) {
        const response = await fetch(media);
        if (!response.ok) {
            throw new Error(`media download failed: HTTP ${response.status}`);
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        return {
            fileSha256: sha256(bytes),
            byteLength: bytes.byteLength,
            body: bytes,
        };
    }
    throw new Error('media upload received unsupported source type');
}

async function getMediaConn(suki) {
    if (typeof suki?.refreshMediaConn !== 'function') {
        throw new Error('refreshMediaConn unavailable');
    }
    const conn = await suki.refreshMediaConn(false);
    if (!conn || !conn.auth || !Array.isArray(conn.hosts) || !conn.hosts.length) {
        throw new Error('media connection is empty');
    }
    return conn;
}

function mediaHostnames(mediaConn) {
    return (mediaConn.hosts ?? []).map((h) => h?.hostname).filter(Boolean);
}

/**
 * @typedef {object} NewsletterUploadResult
 * @property {string} url - Served media URL.
 * @property {string} directPath - Direct media path.
 * @property {string} [handle] - Upload handle for newsletter messages.
 * @property {string} [metadataUrl] - Metadata URL.
 * @property {string} [thumbnailDirectPath] - Thumbnail direct path, when the server returns one.
 * @property {Buffer} [thumbnailSha256] - Thumbnail SHA-256, when the server returns one.
 * @property {Buffer} fileSha256 - SHA-256 of the uploaded bytes.
 * @property {number} fileLength - Uploaded byte length.
 * @property {string} mediaId - Generated media id sent with the upload.
 * @property {boolean} randomToken - Whether a random upload token was used.
 * @property {string} [finalHash] - Server echo of final_hash.
 * @property {boolean | string} [serverTranscode] - Server echo.
 */

/**
 * Upload plaintext media to WhatsApp's newsletter media endpoints
 * using the live socket's media connection, trying every host and
 * refreshing the connection after each failure. Newsletter media is
 * not end-to-end encrypted, so no encryption step runs here.
 *
 * @param {import('@whiskeysockets/baileys').WASocket} suki - The Baileys socket.
 * @param {Buffer | Uint8Array | ArrayBuffer | string} media - Media bytes or an HTTP(S) URL.
 * @param {string} [mediaKind] - Media kind selecting the upload path.
 * @param {string} [mimetype] - Content-Type sent with the upload.
 * @param {object} [options] - Upload options.
 * @param {boolean} [options.randomToken] - Send a random filehash
 * token instead of the file hash token, like WA Web's channel
 * sticker sound upload; the path segment stays the real hash.
 * @param {boolean} [options.serverTranscode] - Ask the server
 * to transcode (video/ptv/gif only).
 * @param {Buffer | Uint8Array | string} [options.finalHash] -
 * Streaming upload final SHA-256, sent as final_hash.
 * @returns {Promise<NewsletterUploadResult>} The server's upload record.
 */
export async function uploadNewsletter(suki, media, mediaKind = 'image', mimetype = 'image/jpeg', options = {}) {
    const uploadPath = NEWSLETTER_MEDIA_UPLOAD_PATHS[mediaKind];
    if (!uploadPath) {
        throw new Error(`unknown newsletter media type: ${mediaKind}`);
    }
    const prepared = await preparePlaintextUploadSource(media);
    let mediaConn = await getMediaConn(suki);
    const mediaId = generateMediaUploadId();
    const hashToken = toBase64UrlSafe(prepared.fileSha256);
    const uploadToken = options.randomToken ? randomFilehashToken() : hashToken;
    let lastError = null;
    const hosts = mediaHostnames(mediaConn);
    for (let i = 0; i < hosts.length; i++) {
        const host = hosts[i];
        const isLast = i === hosts.length - 1;
        const uploadUrl = buildNewsletterUploadUrl({
            host,
            kind: mediaKind,
            fileSha256: prepared.fileSha256,
            auth: mediaConn.auth,
            token: uploadToken,
            mediaId,
            serverTranscode: options.serverTranscode,
            finalHash: options.finalHash,
        });
        try {
            const response = await fetch(uploadUrl, {
                method: 'POST',
                headers: { 'Content-Type': mimetype },
                body: prepared.body,
            });
            const responseBytes = new Uint8Array(await response.arrayBuffer());
            if (response.status < 200 || response.status >= 300) {
                throw new Error(`newsletter media upload failed with status ${response.status}`);
            }
            let parsed;
            try {
                parsed = JSON.parse(Buffer.from(responseBytes).toString('utf8'));
            } catch (error) {
                throw new Error(`newsletter media upload returned invalid json: ${error.message}`);
            }
            return {
                ...parseNewsletterUploadResponse(parsed),
                fileSha256: prepared.fileSha256,
                fileLength: prepared.byteLength,
                mediaId,
                randomToken: !!options.randomToken,
            };
        } catch (error) {
            lastError = error;
            if (isLast) break;
            try {
                mediaConn = await suki.refreshMediaConn(true);
            } catch {}
        }
    }
    throw lastError ?? new Error('media connection contains no usable host');
}

export default uploadNewsletter;
