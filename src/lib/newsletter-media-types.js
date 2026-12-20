/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Newsletter (channel) MMS media types that Baileys does not
 * carry. Baileys' MEDIA_PATH_MAP (src/Defaults) only knows the
 * encrypted chat paths (/mms/image, /mms/video, /mms/document,
 * /mms/audio, thumbnail-link folded into /mms/image) and its
 * MediaType union has no sticker-pack or music-artwork member
 * at all, so a channel upload built through Baileys would land
 * on an encrypted-chat path or fail type lookup. WA Web keeps
 * a separate plaintext namespace per kind under /newsletter/
 * (WAWebMmsClientFormatHashUrl formats
 * /<type>/<hash>?auth&token&media_id for these), including
 * newsletter-document, newsletter-sticker-pack,
 * newsletter-thumbnail-link, and newsletter-music-artwork.
 * The bot's newsletter-upload.js already mapped document,
 * sticker-pack, and thumbnail-link; music-artwork,
 * server_transcode, and the streaming final_hash were the
 * missing pieces, collected here so the mapping has one home.
 *
 * Nothing here uploads: URL building and response parsing are
 * pure, and chat-scope derivation returns Baileys' existing
 * paths unchanged so normal chat media cannot regress.
 */

export const NEWSLETTER_MEDIA_TYPES = Object.freeze({
    image: { path: '/newsletter/newsletter-image', serverType: 'newsletter-image', mimetype: 'image/jpeg' },
    video: { path: '/newsletter/newsletter-video', serverType: 'newsletter-video', mimetype: 'video/mp4', serverTranscode: true },
    audio: { path: '/newsletter/newsletter-audio', serverType: 'newsletter-audio', mimetype: 'audio/ogg; codecs=opus' },
    document: { path: '/newsletter/newsletter-document', serverType: 'newsletter-document', mimetype: 'application/octet-stream' },
    sticker: { path: '/newsletter/newsletter-sticker', serverType: 'newsletter-sticker', mimetype: 'image/webp' },
    'sticker-pack': { path: '/newsletter/newsletter-sticker-pack', serverType: 'sticker-pack', mimetype: 'application/zip' },
    gif: { path: '/newsletter/newsletter-gif', serverType: 'newsletter-gif', mimetype: 'video/mp4', serverTranscode: true },
    ptt: { path: '/newsletter/newsletter-ptt', serverType: 'newsletter-ptt', mimetype: 'audio/ogg; codecs=opus' },
    ptv: { path: '/newsletter/newsletter-ptv', serverType: null, mimetype: 'video/mp4', serverTranscode: true },
    'thumbnail-link': { path: '/newsletter/newsletter-thumbnail-link', serverType: 'newsletter-thumbnail-link', mimetype: 'image/jpeg' },
    'music-artwork': { path: '/newsletter/newsletter-music-artwork', serverType: 'newsletter-music-artwork', mimetype: 'image/jpeg' },
});

export const CHAT_MEDIA_PATHS = Object.freeze({
    image: '/mms/image',
    video: '/mms/video',
    audio: '/mms/audio',
    document: '/mms/document',
    sticker: '/mms/image',
    gif: '/mms/video',
    ptt: '/mms/audio',
    ptv: '/mms/video',
    'thumbnail-link': '/mms/image',
});

export const NEWSLETTER_MEDIA_AB_GATES = Object.freeze([
    'web_channel_video_server_transcode_upload',
    'channels_music_receiver_enabled',
    'channels_sticker_pack_rendering',
    'channels_audio_files_sender_enabled',
    'channel_supported_message_types',
]);

const HASH_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function toHashToken(hash) {
    if (hash instanceof Uint8Array) {
        return Buffer.from(hash).toString('base64')
            .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    }
    if (typeof hash === 'string') {
        return hash.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    }
    throw new Error('hash harus Buffer/Uint8Array atau string base64');
}

function requireHashToken(hash, label) {
    const token = toHashToken(hash);
    if (!HASH_TOKEN_PATTERN.test(token)) {
        throw new Error(`${label} bukan SHA-256 base64url yang valid`);
    }
    return token;
}

/**
 * Resolve the MMS upload target for one media kind. Newsletter
 * destinations get the plaintext /newsletter/ path; everything
 * else keeps Baileys' encrypted chat path, and kinds with no
 * chat equivalent report supported:false instead of guessing.
 *
 * @param {object} input - Derivation input.
 * @param {string} input.kind - Media kind, e.g. document.
 * @param {string} [input.chatJid] - Destination JID.
 * @param {boolean} [input.isNewsletter] - Explicit channel flag.
 * @returns {{scope: string, kind: string, path: string | null, encrypted: boolean, supported: boolean}} Upload target.
 */
export function deriveMediaUploadTarget({ kind, chatJid, isNewsletter } = {}) {
    if (!NEWSLETTER_MEDIA_TYPES[kind]) {
        throw new Error(`unknown newsletter media type: ${kind}`);
    }
    const newsletter = isNewsletter ?? String(chatJid ?? '').endsWith('@newsletter');
    if (newsletter) {
        return {
            scope: 'newsletter',
            kind,
            path: NEWSLETTER_MEDIA_TYPES[kind].path,
            encrypted: false,
            supported: true,
        };
    }
    const path = CHAT_MEDIA_PATHS[kind] ?? null;
    return { scope: 'chat', kind, path, encrypted: true, supported: path !== null };
}

/**
 * Build one newsletter MMS upload URL in WA Web's hash-url
 * shape. server_transcode is only accepted for the video-like
 * kinds WA Web transcodes server-side for channels (gated by
 * web_channel_video_server_transcode_upload); final_hash
 * carries the streaming upload's final SHA-256 so the server
 * can close a streamed upload whose bytes were not hashed up
 * front. Both are opt-in and absent by default.
 *
 * @param {object} input - URL parts.
 * @param {string} input.host - Media host hostname.
 * @param {string} input.kind - Media kind.
 * @param {Buffer | Uint8Array | string} input.fileSha256 - Plaintext SHA-256.
 * @param {string} input.auth - Media-connection auth token.
 * @param {string} [input.token] - Upload token; defaults to the file hash token.
 * @param {string} [input.mediaId] - Generated media id.
 * @param {boolean} [input.serverTranscode] - Ask the server to transcode.
 * @param {Buffer | Uint8Array | string} [input.finalHash] - Streaming final SHA-256.
 * @returns {string} Upload URL.
 */
export function buildNewsletterUploadUrl({ host, kind, fileSha256, auth, token, mediaId, serverTranscode, finalHash } = {}) {
    const entry = NEWSLETTER_MEDIA_TYPES[kind];
    if (!entry) {
        throw new Error(`unknown newsletter media type: ${kind}`);
    }
    if (!host || !auth) {
        throw new Error('host dan auth wajib ada');
    }
    if (serverTranscode && !entry.serverTranscode) {
        throw new Error(`server_transcode tidak berlaku untuk ${kind}`);
    }
    const hashToken = requireHashToken(fileSha256, 'fileSha256');
    const params = new URLSearchParams({
        auth,
        token: token ?? hashToken,
    });
    if (mediaId !== undefined) {
        params.set('media_id', String(mediaId));
    }
    if (serverTranscode) {
        params.set('server_transcode', '1');
    }
    if (finalHash !== undefined) {
        params.set('final_hash', requireHashToken(finalHash, 'finalHash'));
    }
    return `https://${host}${entry.path}/${hashToken}?${params.toString()}`;
}

/**
 * Normalize a newsletter upload response, keeping the
 * final_hash / server_transcode echoes when the server sends
 * them instead of dropping unknown fields silently.
 *
 * @param {object} parsed - Parsed JSON response body.
 * @returns {object} Normalized upload record.
 */
export function parseNewsletterUploadResponse(parsed) {
    if (!parsed?.url || !parsed?.direct_path) {
        throw new Error('newsletter media upload response missing url/direct_path');
    }
    return {
        url: parsed.url,
        directPath: parsed.direct_path,
        handle: parsed.handle,
        metadataUrl: parsed.metadata_url,
        thumbnailDirectPath: parsed.thumbnail_info?.thumbnail_direct_path,
        thumbnailSha256: parsed.thumbnail_info?.thumbnail_sha256
            ? Buffer.from(parsed.thumbnail_info.thumbnail_sha256, 'base64')
            : undefined,
        finalHash: parsed.final_hash,
        serverTranscode: parsed.server_transcode,
    };
}

/**
 * Mapping rows for display: kind, newsletter path, chat path,
 * and whether server transcode applies.
 *
 * @returns {object[]} One row per media kind.
 */
export function newsletterMediaMappingTable() {
    return Object.entries(NEWSLETTER_MEDIA_TYPES).map(([kind, entry]) => ({
        kind,
        newsletterPath: entry.path,
        chatPath: CHAT_MEDIA_PATHS[kind] ?? null,
        serverType: entry.serverType,
        mimetype: entry.mimetype,
        serverTranscode: !!entry.serverTranscode,
    }));
}
