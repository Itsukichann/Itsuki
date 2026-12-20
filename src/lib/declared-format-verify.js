/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Declared-versus-detected media format verification.
 *
 * Baileys checked first: it trusts the message mimetype and
 * media kind when downloading and sending, and the bot's
 * existing checks are narrower (sticker RIFF structure,
 * sticker-sound container sniff, plaintext hash). Nothing
 * cross-checks the declared mimetype against the actual
 * container magic across media kinds, so a document declared
 * as PDF carrying a ZIP, or an imageMessage carrying MP4
 * bytes, is only caught downstream by a player or viewer.
 *
 * This sniffs magic bytes for the containers WhatsApp media
 * actually carries and compares them with the declared
 * mimetype. It is a consistency signal, not a safety proof:
 * polyglot files can satisfy two magics, and unknown magic
 * is reported as unknown, never as a mismatch.
 */

const FTYP_BRANDS = {
    isom: 'video/mp4',
    iso2: 'video/mp4',
    mp41: 'video/mp4',
    mp42: 'video/mp4',
    avc1: 'video/mp4',
    dash: 'video/mp4',
    'M4V ': 'video/mp4',
    'M4A ': 'audio/mp4',
    'M4P ': 'audio/mp4',
    'qt  ': 'video/quicktime',
    '3gp4': 'video/3gpp',
    '3gp5': 'video/3gpp',
};

const DECLARED_ALIASES = {
    'image/jpg': 'image/jpeg',
    'image/pjpeg': 'image/jpeg',
    'audio/x-m4a': 'audio/mp4',
    'audio/mpeg3': 'audio/mpeg',
    'application/x-pdf': 'application/pdf',
    'application/x-zip-compressed': 'application/zip',
};

function startsWith(bytes, signature, offset = 0) {
    return signature.every((byte, index) => bytes[offset + index] === byte);
}

function ascii(bytes, start, end) {
    return bytes.subarray(start, end).toString('ascii');
}

/**
 * Detect a container format from magic bytes.
 *
 * @param {Buffer | Uint8Array} input - Media bytes (head is enough).
 * @returns {{mimetype: string, container: string} | undefined}
 */
export function detectMediaFormat(input) {
    const bytes = Buffer.from(input ?? []);
    if (bytes.length < 4) {
        return undefined;
    }
    if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
        return { mimetype: 'image/jpeg', container: 'jpeg' };
    }
    if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
        return { mimetype: 'image/png', container: 'png' };
    }
    if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') {
        return { mimetype: 'image/webp', container: 'webp' };
    }
    if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WAVE') {
        return { mimetype: 'audio/wav', container: 'wav' };
    }
    if (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a') {
        return { mimetype: 'image/gif', container: 'gif' };
    }
    if (ascii(bytes, 4, 8) === 'ftyp') {
        const brand = ascii(bytes, 8, 12);
        const mimetype = FTYP_BRANDS[brand];
        return mimetype ? { mimetype, container: `ftyp:${brand.trim()}` } : undefined;
    }
    if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
        return { mimetype: 'video/webm', container: 'ebml' };
    }
    if (ascii(bytes, 0, 4) === 'OggS') {
        const head = bytes.subarray(0, 512).toString('latin1');
        return head.includes('OpusHead')
            ? { mimetype: 'audio/ogg; codecs=opus', container: 'ogg-opus' }
            : { mimetype: 'audio/ogg', container: 'ogg' };
    }
    if (ascii(bytes, 0, 3) === 'ID3' || startsWith(bytes, [0xff, 0xfb]) || startsWith(bytes, [0xff, 0xf3])) {
        return { mimetype: 'audio/mpeg', container: 'mp3' };
    }
    if (ascii(bytes, 0, 4) === '%PDF') {
        return { mimetype: 'application/pdf', container: 'pdf' };
    }
    if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
        return { mimetype: 'application/zip', container: 'zip' };
    }
    return undefined;
}

function normalizeDeclared(mimetype) {
    const base = String(mimetype ?? '').split(';')[0].trim().toLowerCase();
    return DECLARED_ALIASES[base] ?? base;
}

/**
 * Compare declared mimetype with detected container magic.
 *
 * @param {object} opts
 * @param {string} [opts.declaredMimetype] - Message mimetype.
 * @param {Buffer | Uint8Array} opts.bytes - Media bytes.
 * @returns {object} Verdict: match, mismatch, or unknown.
 */
export function verifyDeclaredFormat(opts) {
    const declared = normalizeDeclared(opts.declaredMimetype);
    const detected = detectMediaFormat(opts.bytes);
    if (!declared || !detected) {
        return { verdict: 'unknown', declared: declared || undefined, detected };
    }
    const detectedBase = normalizeDeclared(detected.mimetype);
    const opusDeclared = String(opts.declaredMimetype ?? '').toLowerCase().includes('opus');
    let verdict = declared === detectedBase ? 'match' : 'mismatch';
    if (verdict === 'match' && opusDeclared && detected.container !== 'ogg-opus') {
        verdict = 'mismatch';
    }
    return { verdict, declared, detected };
}

/**
 * Mock self-test over synthetic magic-byte headers.
 *
 * @returns {{ok: boolean, checks: string[]}} Result.
 */
export function declaredFormatMockSelfTest() {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom')]);
    const m4a = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypM4A ')]);
    const oggOpus = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(23), Buffer.from('OpusHead')]);
    const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]);
    const cases = [
        verifyDeclaredFormat({ declaredMimetype: 'image/jpeg', bytes: jpeg }),
        verifyDeclaredFormat({ declaredMimetype: 'image/jpeg', bytes: mp4 }),
        verifyDeclaredFormat({ declaredMimetype: 'audio/mp4', bytes: m4a }),
        verifyDeclaredFormat({ declaredMimetype: 'audio/ogg; codecs=opus', bytes: oggOpus }),
        verifyDeclaredFormat({ declaredMimetype: 'application/pdf', bytes: zip }),
        verifyDeclaredFormat({ declaredMimetype: 'image/png', bytes: Buffer.from([1, 2, 3, 4, 5]) }),
    ];
    const verdicts = cases.map((entry) => entry.verdict).join(',');
    const checks = [
        `verdict berurutan: ${verdicts}`,
        `ftyp brand terdeteksi: ${cases[1].detected.container}, ${cases[2].detected.container}`,
        `ogg opus terdeteksi: ${cases[3].detected.container}`,
        'magic tidak dikenal dilaporkan unknown, bukan mismatch',
    ];
    const ok = verdicts === 'match,mismatch,match,match,mismatch,unknown';
    return { ok, checks };
}
