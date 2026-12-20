/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';
import { downloadContentFromMessage, normalizeMessageContent } from '@whiskeysockets/baileys';
import { fetchBytes } from './media-helpers.js';

const THUMBNAIL_TYPES = {
    imageMessage: 'thumbnail-image',
    videoMessage: 'thumbnail-video',
    documentMessage: 'thumbnail-document',
    stickerPackMessage: 'thumbnail-sticker-pack',
};

/**
 * Find the media body carrying a server thumbnail in a message.
 *
 * @param {object} message - WAMessage content.
 * @returns {{kind: string, body: object}|null} Media kind and body.
 */
export function thumbnailSourceOf(message) {
    const content = normalizeMessageContent(message) ?? {};
    for (const kind of Object.keys(THUMBNAIL_TYPES)) {
        const body = content[kind];
        if (body && typeof body === 'object' && (body.thumbnailDirectPath || body.jpegThumbnail)) {
            return { kind, body };
        }
    }
    return null;
}

async function streamToBuffer(stream) {
    const chunks = [];
    for await (const chunk of stream) {
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

/**
 * Download the server-generated preview thumbnail of a media
 * message without fetching the full media. Encrypted thumbnails
 * decrypt with the message media key under the thumbnail HKDF
 * info Baileys already maps; channel thumbnails carry no media
 * key and are fetched plain. Falls back to the inline
 * jpegThumbnail when no thumbnailDirectPath is present.
 *
 * @param {{kind: string, body: object}} source - From thumbnailSourceOf.
 * @returns {Promise<Buffer|null>} Thumbnail image bytes.
 */
export async function downloadThumbnailPreview({ kind, body }) {
    if (body.thumbnailDirectPath) {
        let bytes = null;
        if (body.mediaKey) {
            const stream = await downloadContentFromMessage(
                { mediaKey: body.mediaKey, directPath: body.thumbnailDirectPath, thumbnailEncSha256: body.thumbnailEncSha256 },
                THUMBNAIL_TYPES[kind],
                {},
            );
            bytes = await streamToBuffer(stream);
        } else {
            bytes = await fetchBytes(`https://mmg.whatsapp.net${body.thumbnailDirectPath}`, {
                maxBytes: 10 * 1024 * 1024,
            });
        }
        if (bytes?.length) {
            const expected = body.thumbnailSha256
                ? Buffer.from(body.thumbnailSha256).toString('hex')
                : null;
            if (!expected || createHash('sha256').update(bytes).digest('hex') === expected) {
                return bytes;
            }
        }
    }
    if (body.jpegThumbnail) {
        const inline = Buffer.from(body.jpegThumbnail);
        if (inline.length) {
            return inline;
        }
    }
    return null;
}
