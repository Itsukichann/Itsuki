/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { imageDimensions, resizeJpegMaxEdge } from './image.js';

const IMAGE_SD_EDGE = 1600;
const IMAGE_HD_EDGE = 2560;

function isBuffer(value) {
    return Buffer.isBuffer(value) && value.length > 0;
}

function pngNeedsSingle(bytes) {
    if (!bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
        return false;
    }
    // A JPEG pair would flatten alpha and drop animation: IHDR
    // color types 4 and 6 carry alpha, a tRNS chunk adds it to
    // types 0, 2, and 3, and an acTL chunk marks an APNG. Both
    // chunks precede IDAT; a malformed chunk walk also stays
    // single rather than guessing the image is opaque and still.
    let offset = 8;
    while (offset + 8 <= bytes.length) {
        const length = bytes.readUInt32BE(offset);
        const type = bytes.toString('latin1', offset + 4, offset + 8);
        if (type === 'IDAT' || type === 'IEND') {
            return false;
        }
        if (type === 'acTL' || type === 'tRNS') {
            return true;
        }
        if (type === 'IHDR' && (bytes[offset + 8 + 9] === 4 || bytes[offset + 8 + 9] === 6)) {
            return true;
        }
        offset += 12 + length;
    }
    return true;
}

function isAnimatedImage(bytes, mimetype) {
    if (mimetype === 'image/gif' || mimetype === 'image/webp') {
        return true;
    }
    const head = bytes.subarray(0, 12).toString('latin1');
    return head.startsWith('GIF8') || (head.startsWith('RIFF') && head.slice(8) === 'WEBP');
}

async function prepareImagePair(content) {
    const bytes = content.image;
    if (isAnimatedImage(bytes, content.mimetype) || pngNeedsSingle(bytes)) {
        return null;
    }
    const dimensions = await imageDimensions(bytes);
    if (!dimensions) {
        return null;
    }
    const longest = Math.max(dimensions.width, dimensions.height);
    if (longest <= IMAGE_SD_EDGE) {
        return null;
    }
    const sd = await resizeJpegMaxEdge(bytes, IMAGE_SD_EDGE, 80);
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
    const hd = isJpeg && longest <= IMAGE_HD_EDGE
        ? bytes
        : await resizeJpegMaxEdge(bytes, IMAGE_HD_EDGE, 90);
    const { caption, contextInfo, mentions, width, height, ...rest } = content;
    return {
        parent: {
            ...rest,
            image: sd,
            mimetype: 'image/jpeg',
            caption,
            mentions,
            contextInfo: { ...contextInfo, pairedMediaType: 3 },
        },
        child: {
            image: hd,
            mimetype: 'image/jpeg',
            jpegThumbnail: content.jpegThumbnail,
            contextInfo: { pairedMediaType: 4 },
        },
    };
}

/**
 * Turn an eligible image send into a WhatsApp paired HD
 * upload: an SD parent carrying caption, mentions, and quote, plus
 * a hidden HD child linked by the HD association. Returns null for
 * anything that must stay a single send: channels, broadcast,
 * status, non-album association children, view-once,
 * GIF-playback, PTV, scheduled sends, small media whose child
 * would not beat the parent, and media already carrying a
 * pairedMediaType. Preparation failures also return null, so the
 * caller falls back to the original single send.
 *
 * @param {string} jid - Destination chat.
 * @param {object} content - Baileys message content.
 * @param {object} [options] - Send options.
 * @returns {Promise<{parent: object, child: object}|null>}
 */
export async function preparePairedMedia(jid, content, options = {}) {
    try {
        if (!content || typeof content !== 'object') {
            options.logger?.warn({ reason: 'no-content' }, 'paired HD skipped; sending single');
            return null;
        }
        if (jid.endsWith('@newsletter') || jid.endsWith('@broadcast')) {
            return null;
        }
        if (options.groupStatus || options.scheduledTimestamp !== undefined || options.messageId) {
            return null;
        }
        // An album child may itself be the SD parent: it keeps its
        // MEDIA_ALBUM association to the container, and the HD child
        // associates to the album child. One association per message
        // is enough because parent and child are separate messages.
        if ((content.association && content.association.type !== 'MEDIA_ALBUM')
            || content.viewOnce || content.gifPlayback || content.ptv) {
            return null;
        }
        if (content.contextInfo?.pairedMediaType !== undefined) {
            return null;
        }
        if (isBuffer(content.image)) {
            return await prepareImagePair(content);
        }
        // Video pairing stays off: the SD parent looked worse,
        // transcoding was slow, and exotic audio layouts lost
        // sound. Videos send single with streamingSidecar.
        return null;
    } catch (error) {
        options.logger?.warn({ err: error }, 'paired HD preparation failed; sending single');
        return null;
    }
}
