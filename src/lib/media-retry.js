/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Media retry (RMR): ask the sender device to re-upload expired
 * media so a fresh directPath can be downloaded again. Baileys
 * 7.2.4 already implements the protocol in
 * `suki.updateMediaMessage` (encryptMediaRetryRequest +
 * decryptMediaRetryData, HKDF info "WhatsApp Media Retry
 * Notification"); this module only adds eligibility checks, a
 * timeout (Baileys waits without one), and result shaping for
 * the command. Newsletter media is plaintext and has no
 * mediaKey, so it can never be re-uploaded this way.
 */

const MEDIA_FIELDS = [
    'imageMessage',
    'videoMessage',
    'audioMessage',
    'documentMessage',
    'stickerMessage',
    'stickerPackMessage',
    'audioStickerPackMessage',
];

const MAX_BYTES = 100 * 1024 * 1024;

/**
 * Find the downloadable media body inside a message payload,
 * unwrapping the common wrappers.
 *
 * @param {object} message - Message protobuf content.
 * @returns {{field: string, body: object} | undefined} Media body.
 */
export function mediaBodyOf(message) {
    let content = message;
    for (let depth = 0; depth < 4 && content; depth += 1) {
        const field = MEDIA_FIELDS.find((name) => content[name]);
        if (field) {
            return { field, body: content[field] };
        }
        content = content.ephemeralMessage?.message
            ?? content.viewOnceMessage?.message
            ?? content.viewOnceMessageV2?.message
            ?? content.documentWithCaptionMessage?.message
            ?? content.lottieStickerMessage?.message
            ?? content.audioStickerMessage?.message;
    }
    return undefined;
}

/**
 * Whether a message can be re-uploaded through media retry.
 *
 * @param {object} key - Message key.
 * @param {object} message - Message protobuf content.
 * @returns {{ok: boolean, reason?: string, field?: string, body?: object}} Verdict.
 */
export function rmrEligibility(key, message) {
    if (String(key?.remoteJid ?? '').endsWith('@newsletter')) {
        return { ok: false, reason: 'Media channel tidak terenkripsi, tidak bisa diminta upload ulang.' };
    }
    const found = mediaBodyOf(message);
    if (!found) {
        return { ok: false, reason: 'Reply foto, video, audio, dokumen, atau sticker dulu, lalu .rmr.' };
    }
    if (!found.body.mediaKey) {
        return { ok: false, reason: 'Media itu tidak punya mediaKey, tidak bisa diminta upload ulang.' };
    }
    const size = Number(found.body.fileLength ?? 0);
    if (size > MAX_BYTES) {
        return { ok: false, reason: 'Media itu lebih dari 100 MB, terlalu besar untuk diambil ulang.' };
    }
    return { ok: true, ...found };
}

/**
 * Request a re-upload and download the refreshed media.
 *
 * @param {object} suki - Baileys socket with updateMediaMessage.
 * @param {object} message - Full WAMessage ({key, message}).
 * @param {object} [opts] - Options.
 * @param {number} [opts.timeoutMs] - Re-upload wait limit.
 * @param {Function} [opts.download] - Download function override.
 * @returns {Promise<{bytes: Buffer, field: string, body: object}>} Downloaded media.
 */
export async function requestMediaReupload(suki, message, opts = {}) {
    const verdict = rmrEligibility(message?.key, message?.message);
    if (!verdict.ok) {
        const error = new Error(verdict.reason);
        error.code = 'rmr-ineligible';
        throw error;
    }
    const clone = structuredClone(message);
    let timer;
    try {
        await Promise.race([
            suki.updateMediaMessage(clone),
            new Promise((_, reject) => {
                timer = setTimeout(() => {
                    const error = new Error('Perangkat pengirim tidak menjawab permintaan upload ulang.');
                    error.code = 'rmr-timeout';
                    reject(error);
                }, opts.timeoutMs ?? 60000);
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
    const download = opts.download
        ?? ((msg) => suki.downloadMediaMessage(msg, 'buffer', {}));
    const bytes = await download(clone);
    const refreshed = mediaBodyOf(clone.message);
    return { bytes: Buffer.from(bytes), field: refreshed.field, body: refreshed.body };
}
