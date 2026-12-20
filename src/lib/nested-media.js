/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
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

function bytesFrom(value) {
    if (Buffer.isBuffer(value)) {
        return value;
    }
    if (value instanceof Uint8Array) {
        return Buffer.from(value);
    }
    if (typeof value === 'string' && value) {
        const bytes = Buffer.from(value, 'base64');
        return bytes.length === 32 ? bytes : undefined;
    }
    return undefined;
}

function imagineKind(mimetype) {
    if (typeof mimetype === 'string' && mimetype.startsWith('video/')) {
        return 'video';
    }
    if (typeof mimetype === 'string' && mimetype.startsWith('audio/')) {
        return 'audio';
    }
    if (typeof mimetype === 'string' && mimetype && !mimetype.startsWith('image/')) {
        return 'document';
    }
    return 'image';
}

function collectBotImagineMedia(content, sources) {
    const list = content.messageContextInfo?.botMetadata
        ?.unifiedResponseMutation?.mediaDetailsMetadataList;
    if (!Array.isArray(list)) {
        return;
    }
    list.forEach((item, index) => {
        const highRes = isObject(item?.highResMedia) ? item.highResMedia : null;
        const body = highRes ?? item?.previewMedia;
        const mediaKey = bytesFrom(body?.mediaKey);
        const fileSha256 = bytesFrom(body?.fileSha256);
        if (!isObject(body) || !body.directPath || !mediaKey || !fileSha256
            || !bytesFrom(body.fileEncSha256)) {
            return;
        }
        const kind = imagineKind(body.mimetype);
        sources.push({
            kind,
            label: `Meta AI Imagine${list.length > 1 ? ` ${index + 1}` : ''} (${highRes ? 'high-res' : 'preview'})`,
            body: { directPath: body.directPath, mediaKey, fileSha256 },
            downloadType: kind,
            mimetype: body.mimetype || 'image/jpeg',
            fileName: kind === 'document' ? 'meta-ai-imagine.bin' : undefined,
            imagineTier: highRes ? 3 : 1,
            dedupeKey: `bot:${body.directPath}`,
        });
    });
}

function trustedImagineUrl(url) {
    if (typeof url !== 'string' || !url) {
        return false;
    }
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'https:'
            && (parsed.hostname === 'whatsapp.net'
                || parsed.hostname.endsWith('.whatsapp.net'));
    } catch {
        return false;
    }
}

function pushImagineUrl(sources, url, mimetype, tier) {
    if (!trustedImagineUrl(url)) {
        return;
    }
    const kind = imagineKind(mimetype);
    sources.push({
        kind,
        label: `Meta AI Imagine (${tier > 1 ? 'high-res' : 'preview'})`,
        body: { plainUrl: url },
        downloadType: kind,
        mimetype: mimetype || 'image/jpeg',
        fileName: kind === 'document' ? 'meta-ai-imagine.bin' : undefined,
        imagineTier: tier,
        dedupeKey: `url:${url}`,
    });
}

function collectUnifiedImagineMedia(value, sources, depth) {
    if (!isObject(value) || depth > 8 || sources.length >= MAX_NESTED_ITEMS) {
        return;
    }
    if (Array.isArray(value)) {
        value.forEach((item) => collectUnifiedImagineMedia(item, sources, depth + 1));
        return;
    }
    const full = value.full_image;
    const preview = value.preview_image;
    if (isObject(full) || isObject(preview)) {
        const chosen = isObject(full) && full.url ? full : preview;
        if (isObject(chosen)) {
            pushImagineUrl(
                sources,
                chosen.url,
                chosen.mime_type,
                chosen === full ? 2 : 1,
            );
        }
    }
    Object.values(value).forEach((item) => {
        if (item !== full && item !== preview) {
            collectUnifiedImagineMedia(item, sources, depth + 1);
        }
    });
}

function parseUnifiedResponse(unifiedResponse) {
    const raw = unifiedResponse?.gzipData ?? unifiedResponse?.data;
    if (raw == null) {
        return undefined;
    }
    try {
        let bytes;
        if (Buffer.isBuffer(raw) || raw instanceof Uint8Array) {
            bytes = Buffer.from(raw);
        } else if (typeof raw === 'string') {
            bytes = raw.trimStart().startsWith('{')
                ? Buffer.from(raw)
                : Buffer.from(raw, 'base64');
        } else {
            return undefined;
        }
        if (bytes.length > 5 * 1024 * 1024) {
            return undefined;
        }
        if (unifiedResponse.gzipData != null) {
            bytes = gunzipSync(bytes, { maxOutputLength: 5 * 1024 * 1024 });
        }
        return JSON.parse(bytes.toString('utf8'));
    } catch {
        return undefined;
    }
}

function collectRichImagineMedia(content, sources) {
    const rich = content.richResponseMessage;
    if (!isObject(rich)) {
        return;
    }
    for (const submessage of rich.submessages ?? []) {
        const grid = submessage?.gridImageMetadata;
        const gridUrls = [
            ...(Array.isArray(grid?.imageUrls) ? grid.imageUrls : []),
            grid?.gridImageUrl,
        ];
        for (const imageUrl of gridUrls) {
            if (isObject(imageUrl)) {
                pushImagineUrl(
                    sources,
                    imageUrl.imageHighResUrl ?? imageUrl.imagePreviewUrl,
                    'image/jpeg',
                    imageUrl.imageHighResUrl ? 2 : 1,
                );
            }
        }
        const inline = submessage?.imageMetadata?.imageUrl;
        if (isObject(inline)) {
            pushImagineUrl(
                sources,
                inline.imageHighResUrl ?? inline.imagePreviewUrl,
                'image/jpeg',
                inline.imageHighResUrl ? 2 : 1,
            );
        }
    }
    collectUnifiedImagineMedia(parseUnifiedResponse(rich.unifiedResponse), sources, 0);
    collectUnifiedImagineMedia(
        parseUnifiedResponse(rich.originalRecipientMetadata),
        sources,
        0,
    );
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

function collectEmbeddedMusic(embedded, sources) {
    if (!isObject(embedded) || !embedded.artworkDirectPath) {
        return false;
    }
    const title = [embedded.title, embedded.author].filter(Boolean).join(' - ');
    sources.push({
        kind: 'image',
        label: title ? `Artwork musik: ${title}` : 'Artwork musik',
        body: {
            directPath: embedded.artworkDirectPath,
            mediaKey: bytesFrom(embedded.artworkMediaKey) ?? embedded.artworkMediaKey,
            fileSha256: bytesFrom(embedded.artworkSha256) ?? embedded.artworkSha256,
        },
        downloadType: 'music-artwork',
        mimetype: 'image/jpeg',
        dedupeKey: `music:${embedded.artworkDirectPath}`,
    });
    return true;
}

function collectAnnotationMusic(body, sources) {
    if (!Array.isArray(body?.annotations)) {
        return;
    }
    for (const annotation of body.annotations) {
        collectEmbeddedMusic(annotation?.embeddedContent?.embeddedMusic, sources);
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
            collectAnnotationMusic(body, sources);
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
    collectBotImagineMedia(content, sources);
    collectRichImagineMedia(content, sources);
    for (const wrapper of ['lottieStickerMessage', 'audioStickerMessage', 'botForwardedMessage']) {
        if (isObject(content[wrapper]?.message)) {
            collect(content[wrapper].message, sources, depth + 1);
            return;
        }
    }
    if (isObject(content.protocolMessage?.editedMessage)) {
        collect(content.protocolMessage.editedMessage, sources, depth + 1);
        return;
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
    collectAnnotationMusic(content.imageMessage, sources);
    collectAnnotationMusic(content.videoMessage, sources);
    const music = content.musicMessage;
    if (isObject(music)) {
        if (!collectEmbeddedMusic(music.embeddedMusic, sources)
            && typeof music.artworkUri === 'string' && music.artworkUri) {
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
 * does not unwrap: Meta AI Imagine media, Lottie stickers,
 * product/catalog images, music artwork (including music
 * annotations on photos/videos), and carousel card headers. For Imagine, the mutation media list is the
 * authoritative set (high-res per item, preview otherwise);
 * unified-response and rich-response image URLs are only a
 * fallback when that list is absent, highest tier first.
 *
 * @param {object} message - WAMessage content.
 * @returns {object[]} Nested media sources, in message order.
 */
export function nestedMediaSourcesOf(message) {
    const sources = [];
    collect(normalizeMessageContent(message), sources, 0);
    const hasBotImagine = sources.some(
        (source) => source.dedupeKey?.startsWith('bot:'),
    );
    const bestUrlTier = Math.max(
        0,
        ...sources
            .filter((source) => source.dedupeKey?.startsWith('url:'))
            .map((source) => source.imagineTier ?? 0),
    );
    const seen = new Set();
    return sources
        .filter((source) => {
            if (!source.imagineTier || source.dedupeKey?.startsWith('bot:')) {
                return true;
            }
            return !hasBotImagine && source.imagineTier === bestUrlTier;
        })
        .filter((source) => {
            if (!source.dedupeKey) {
                return true;
            }
            if (seen.has(source.dedupeKey)) {
                return false;
            }
            seen.add(source.dedupeKey);
            return true;
        })
        .slice(0, MAX_NESTED_ITEMS);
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
                    { mediaKey, directPath: body.directPath, url: body.url, fileEncSha256: body.fileEncSha256 },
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
