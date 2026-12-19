/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';
import { downloadContentFromMessage, normalizeMessageContent } from '@whiskeysockets/baileys';
import { fetchBytes } from './media-helpers.js';

const MAX_NESTED_BYTES = 100 * 1024 * 1024;
const MAX_NESTED_ITEMS = 20;

function isObject(value) {
    return Boolean(value) && typeof value === 'object';
}

function hasDownloadTarget(body) {
    return isObject(body) && Boolean(body.directPath || body.url);
}

function collectProduct(productMessage, sources, labelPrefix) {
    const productImage = productMessage?.product?.productImage;
    if (hasDownloadTarget(productImage)) {
        const title = productMessage.product.title;
        sources.push({
            kind: 'image',
            label: title ? `${labelPrefix}Produk: ${title}` : `${labelPrefix}Gambar produk`,
            body: productImage,
            downloadType: 'product',
            mimetype: productImage.mimetype || 'image/jpeg',
        });
    }
    const catalogImage = productMessage?.catalog?.catalogImage;
    if (hasDownloadTarget(catalogImage)) {
        sources.push({
            kind: 'image',
            label: `${labelPrefix}Gambar katalog`,
            body: catalogImage,
            downloadType: 'product',
            mimetype: catalogImage.mimetype || 'image/jpeg',
        });
    }
}

function collectHeaderMedia(header, sources, labelPrefix) {
    if (!isObject(header)) {
        return;
    }
    for (const [field, kind, downloadType] of [
        ['imageMessage', 'image', 'image'],
        ['videoMessage', 'video', 'video'],
        ['documentMessage', 'document', 'document'],
    ]) {
        const body = header[field];
        if (hasDownloadTarget(body)) {
            sources.push({
                kind,
                label: `${labelPrefix}${kind === 'image' ? 'Gambar' : kind === 'video' ? 'Video' : 'Dokumen'}`,
                body,
                downloadType,
                mimetype: body.mimetype || '',
                fileName: body.fileName,
            });
        }
    }
    if (isObject(header.productMessage)) {
        collectProduct(header.productMessage, sources, labelPrefix);
    }
}

function collect(content, sources, depth) {
    if (!isObject(content) || depth > 4 || sources.length >= MAX_NESTED_ITEMS) {
        return;
    }
    for (const wrapper of ['lottieStickerMessage', 'audioStickerMessage']) {
        if (isObject(content[wrapper]?.message)) {
            collect(content[wrapper].message, sources, depth + 1);
            return;
        }
    }
    const sticker = content.stickerMessage;
    if (hasDownloadTarget(sticker)
        && (sticker.isLottie || sticker.mimetype === 'application/was')) {
        sources.push({
            kind: 'lottie',
            label: 'Stiker Lottie',
            body: sticker,
            downloadType: 'sticker',
            mimetype: 'application/was',
            fileName: 'sticker.was',
        });
    }
    if (isObject(content.productMessage)) {
        collectProduct(content.productMessage, sources, '');
    }
    const music = content.musicMessage;
    if (isObject(music)) {
        const embedded = music.embeddedMusic;
        if (isObject(embedded) && embedded.artworkDirectPath) {
            const title = [embedded.title, embedded.author].filter(Boolean).join(' - ');
            sources.push({
                kind: 'image',
                label: title ? `Artwork musik: ${title}` : 'Artwork musik',
                body: {
                    directPath: embedded.artworkDirectPath,
                    mediaKey: embedded.artworkMediaKey,
                    fileSha256: embedded.artworkSha256,
                },
                downloadType: 'music-artwork',
                mimetype: 'image/jpeg',
            });
        } else if (typeof music.artworkUri === 'string' && music.artworkUri) {
            sources.push({
                kind: 'image',
                label: 'Artwork musik',
                body: { plainUrl: music.artworkUri },
                downloadType: 'music-artwork',
                mimetype: 'image/jpeg',
            });
        }
    }
    const interactive = content.interactiveMessage;
    if (isObject(interactive)) {
        const cards = interactive.carouselMessage?.cards;
        if (Array.isArray(cards)) {
            cards.forEach((card, index) => {
                collectHeaderMedia(card?.header, sources, `Kartu ${index + 1}: `);
                if (isObject(card?.carouselMessage)) {
                    collect({ interactiveMessage: card }, sources, depth + 1);
                }
            });
        }
        if (isObject(interactive.header?.productMessage)) {
            collectProduct(interactive.header.productMessage, sources, '');
        }
    }
}

/**
 * Find media nested inside containers Baileys' download path
 * does not unwrap: Lottie stickers, product/catalog images,
 * music artwork, and carousel card headers.
 *
 * @param {object} message - WAMessage content.
 * @returns {object[]} Nested media sources, in message order.
 */
export function nestedMediaSourcesOf(message) {
    const sources = [];
    collect(normalizeMessageContent(message), sources, 0);
    return sources.slice(0, MAX_NESTED_ITEMS);
}

async function streamToBufferCapped(stream) {
    const chunks = [];
    let total = 0;
    for await (const chunk of stream) {
        total += chunk.length;
        if (total > MAX_NESTED_BYTES) {
            throw new Error('nested media too large');
        }
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

/**
 * Download one nested media source. Encrypted bodies decrypt
 * through Baileys' own downloadContentFromMessage with the
 * media type WA Web uses for that container; bodies without a
 * media key (newsletter artwork) and plain artwork URIs are
 * fetched directly. The plaintext hash is verified when the
 * message carries one.
 *
 * @param {object} source - From nestedMediaSourcesOf.
 * @returns {Promise<Buffer>} Downloaded bytes.
 */
export async function downloadNestedMedia(source) {
    const { body, downloadType } = source;
    const declared = Number(body.fileLength ?? 0);
    if (declared > MAX_NESTED_BYTES) {
        throw new Error('nested media too large');
    }
    let bytes;
    if (body.plainUrl) {
        bytes = await fetchBytes(body.plainUrl, { maxBytes: MAX_NESTED_BYTES });
    } else if (body.mediaKey) {
        const keys = [body.mediaKey, body.contextInfo?.mediaDomainInfo?.e2EeMediaKey]
            .filter(Boolean)
            .filter((key, index, all) => all.findIndex(
                (other) => Buffer.from(other).equals(Buffer.from(key)),
            ) === index);
        let lastError;
        for (const mediaKey of keys) {
            try {
                const stream = await downloadContentFromMessage(
                    { mediaKey, directPath: body.directPath, url: body.url },
                    downloadType,
                    {},
                );
                const candidate = await streamToBufferCapped(stream);
                if (body.fileSha256
                    && createHash('sha256').update(candidate).digest('hex')
                        !== Buffer.from(body.fileSha256).toString('hex')) {
                    throw new Error('nested media hash mismatch');
                }
                bytes = candidate;
                break;
            } catch (error) {
                lastError = error;
            }
        }
        if (!bytes) {
            throw lastError ?? new Error('nested media download empty');
        }
    } else if (body.directPath) {
        bytes = await fetchBytes(`https://mmg.whatsapp.net${body.directPath}`, {
            maxBytes: MAX_NESTED_BYTES,
        });
    } else {
        throw new Error('nested media has no download target');
    }
    if (!bytes?.length) {
        throw new Error('nested media download empty');
    }
    if (body.fileSha256) {
        const expected = Buffer.from(body.fileSha256).toString('hex');
        if (createHash('sha256').update(bytes).digest('hex') !== expected) {
            throw new Error('nested media hash mismatch');
        }
    }
    return bytes;
}
