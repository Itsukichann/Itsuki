/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

function packJson(packName, author, extra) {
    return JSON.stringify({
        'sticker-pack-id': `itsuki-${Date.now()}`,
        'sticker-pack-name': packName,
        'sticker-pack-publisher': author,
        emojis: [],
        ...(extra ?? {}),
    });
}

/**
 * Build the EXIF payload WhatsApp reads as sticker pack metadata:
 * a TIFF header carrying the pack JSON.
 *
 * @param {string} packName - Sticker pack name.
 * @param {string} author - Sticker pack publisher.
 * @param {object} [extra] - Extra metadata fields, e.g.
 * sound-sha256, which WA Web requires in the WebP metadata
 * before it attaches a sticker-pack sound.
 * @returns {Buffer} EXIF payload bytes.
 */
export function buildStrictExif(packName, author, extra) {
    const data = Buffer.from(packJson(packName, author, extra), 'utf8');
    const head = Buffer.alloc(26);
    head.write('II', 0, 'ascii');
    head.writeUInt16LE(42, 2);
    head.writeUInt32LE(8, 4);
    head.writeUInt16LE(1, 8);
    head.writeUInt16LE(0x5741, 10);
    head.writeUInt16LE(7, 12);
    head.writeUInt32LE(data.length, 14);
    head.writeUInt32LE(26, 18);
    head.writeUInt32LE(0, 22);
    return Buffer.concat([head, data]);
}

function parseChunks(webp) {
    const chunks = [];
    let offset = 12;
    while (offset + 8 <= webp.length) {
        const fourcc = webp.toString('ascii', offset, offset + 4);
        const size = webp.readUInt32LE(offset + 4);
        const start = offset + 8;
        const end = start + size;
        if (end > webp.length) {
            return null;
        }
        chunks.push({ fourcc, payload: Buffer.from(webp.subarray(start, end)) });
        offset = end + (size % 2);
    }
    return chunks;
}

/**
 * Check that a buffer is a structurally valid WebP file: a RIFF
 * container whose chunks all fit inside the buffer.
 *
 * @param {Buffer} buf - Bytes to check.
 * @returns {boolean} True when the buffer parses as WebP.
 */
export function isValidWebp(buf) {
    if (buf.length < 12) {
        return false;
    }
    if (buf.toString('ascii', 0, 4) !== 'RIFF') {
        return false;
    }
    if (buf.toString('ascii', 8, 12) !== 'WEBP') {
        return false;
    }
    return Array.isArray(parseChunks(buf));
}

function serialize(chunks) {
    let size = 4;
    for (const c of chunks) {
        size += 8 + c.payload.length + (c.payload.length % 2);
    }
    const buf = Buffer.alloc(8 + size);
    buf.write('RIFF', 0, 'ascii');
    buf.writeUInt32LE(size, 4);
    buf.write('WEBP', 8, 'ascii');
    let o = 12;
    for (const c of chunks) {
        buf.write(c.fourcc, o, 'ascii');
        buf.writeUInt32LE(c.payload.length, o + 4);
        c.payload.copy(buf, o + 8);
        o += 8 + c.payload.length + (c.payload.length % 2);
    }
    return buf;
}

/**
 * Attach an EXIF chunk carrying sticker pack metadata to a WebP
 * buffer. WebP files without an extended header get a synthesized
 * VP8X chunk so the EXIF chunk has a header to hang from; an
 * existing EXIF chunk is replaced. Input that is not a valid
 * WebP file, or whose canvas size cannot be determined, is
 * returned unchanged.
 *
 * @param {Buffer} webp - WebP bytes.
 * @param {Buffer} exif - EXIF payload from {@link buildStrictExif}.
 * @returns {Buffer} WebP bytes with the EXIF chunk, or the input unchanged.
 */
export function injectExif(webp, exif) {
    if (!isValidWebp(webp)) {
        return webp;
    }
    const chunks = parseChunks(webp);
    if (!chunks) {
        return webp;
    }
    const out = [];
    if (chunks[0].fourcc === 'VP8X') {
        const vp8x = Buffer.from(chunks[0].payload);
        vp8x[0] |= 0x08;
        out.push({ fourcc: 'VP8X', payload: vp8x });
        for (let i = 1; i < chunks.length; i++) {
            if (chunks[i].fourcc === 'EXIF') {
                continue;
            }
            out.push(chunks[i]);
        }
    } else {
        const vp8 = chunks.find((c) => c.fourcc === 'VP8 ');
        const vp8l = chunks.find((c) => c.fourcc === 'VP8L');
        let canvas = null;
        if (vp8 && vp8.payload.length >= 10
            && vp8.payload[3] === 0x9d && vp8.payload[4] === 0x01 && vp8.payload[5] === 0x2a) {
            canvas = {
                w: (vp8.payload[6] | (vp8.payload[7] << 8)) & 0x3fff,
                h: (vp8.payload[8] | (vp8.payload[9] << 8)) & 0x3fff,
            };
        } else if (vp8l && vp8l.payload.length >= 5 && vp8l.payload[0] === 0x2f) {
            const b1 = vp8l.payload[1];
            const b2 = vp8l.payload[2];
            const b3 = vp8l.payload[3];
            const b4 = vp8l.payload[4];
            canvas = {
                w: (((b2 & 0x3f) << 8) | b1) + 1,
                h: (((b2 >> 6) & 0x03) | (b3 << 2) | ((b4 & 0x0f) << 10)) + 1,
            };
        }
        if (!canvas) {
            return webp;
        }
        const hasAlpha = chunks.some((c) => c.fourcc === 'ALPH');
        const payload = Buffer.alloc(10);
        payload[0] = (hasAlpha ? 0x02 : 0) | 0x08;
        const w1 = canvas.w - 1;
        const h1 = canvas.h - 1;
        payload[4] = w1 & 0xff;
        payload[5] = (w1 >> 8) & 0xff;
        payload[6] = (w1 >> 16) & 0xff;
        payload[7] = h1 & 0xff;
        payload[8] = (h1 >> 8) & 0xff;
        payload[9] = (h1 >> 16) & 0xff;
        out.push({ fourcc: 'VP8X', payload });
        out.push(...chunks);
    }
    out.push({ fourcc: 'EXIF', payload: exif });
    const result = serialize(out);
    return isValidWebp(result) ? result : webp;
}
