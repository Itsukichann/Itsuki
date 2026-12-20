/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { getAbProp } from './abprops.js';

/**
 * Channel-video DASH and CDN routing probe. WA Web validates
 * dashManifestUrl against one server-minted shape
 * (WAWebGetChannelVideoDashManifestUrl), classifies the
 * manifest body as not-ready, MPD, or parse error
 * (WAWebVideoDashManifestFetcher), parses the CDN oe expiry
 * (WAWebMmsCdnUrlValidationUtils), and routes downloads by an
 * encFilehash bucket over media-conn hosts with separate auth
 * and routes TTLs (WAWebMediaHostsRouteSelection,
 * WAMediaConnParser). Baileys 7.2.4 has none of it: the proto
 * fields survive decode unread, refreshMediaConn keeps only
 * hostname/auth/ttl, and downloads go to hosts[0] or mmg.
 *
 * Read-only and shape-only: no mediaKey, directPath, full URL,
 * auth value, or query value is ever reported.
 */

const DASH_URL_PATTERN = /^https:\/\/mmg\.whatsapp\.net\/channel\/dash\?id=[0-9]{1,20}$/;
const MANIFEST_MAX_BYTES = 256 * 1024;
const MANIFEST_TIMEOUT_MS = 5000;

/**
 * Verdict for a dashManifestUrl value.
 *
 * @param {string | undefined} value - Proto field value.
 * @param {boolean} isNewsletter - Chat is a channel.
 * @returns {string} NO_URL, SERVER_MINTED, or REJECTED.
 */
export function dashManifestVerdict(value, isNewsletter) {
    if (!isNewsletter || !value) {
        return 'NO_URL';
    }
    return DASH_URL_PATTERN.test(value) ? 'SERVER_MINTED' : 'REJECTED';
}

/**
 * Shape summary of a URL without leaking its values.
 *
 * @param {string | undefined} value - URL value.
 * @returns {object | undefined} Host, path prefix, query keys.
 */
export function urlShape(value) {
    if (!value) {
        return undefined;
    }
    try {
        const url = new URL(value);
        return {
            protocol: url.protocol,
            host: url.hostname,
            path: url.pathname.split('/').slice(0, 3).join('/'),
            queryKeys: [...url.searchParams.keys()],
        };
    } catch {
        return { invalid: true };
    }
}

/**
 * Parse the oe expiry parameter of a CDN URL, WA Web style:
 * hex seconds since epoch, clamped to int32.
 *
 * @param {string | undefined} value - URL value.
 * @returns {object | undefined} Expiry metadata.
 */
export function parseOeExpiry(value) {
    if (!value) {
        return undefined;
    }
    let oe;
    try {
        oe = new URL(value).searchParams.get('oe');
    } catch {
        return undefined;
    }
    if (!oe) {
        return undefined;
    }
    const seconds = parseInt(oe, 16);
    if (!Number.isFinite(seconds)) {
        return { invalid: true };
    }
    const clamped = Math.max(-2147483648, Math.min(2147483647, seconds));
    const expiresAt = clamped * 1000;
    return { expiresAt, expired: Date.now() >= expiresAt };
}

/**
 * Big-integer modulo of base64 hash bytes, WA Web's
 * WABase64Modulo nibble walk.
 *
 * @param {string} base64 - Base64 hash.
 * @param {number} modulo - Bucket count.
 * @returns {number} Remainder.
 */
export function base64Modulo(base64, modulo) {
    const bytes = Buffer.from(base64, 'base64');
    let remainder = 0;
    for (const byte of bytes) {
        remainder = ((remainder << 4) + (byte >> 4)) % modulo;
        remainder = ((remainder << 4) + (byte & 0x0f)) % modulo;
    }
    return remainder;
}

/**
 * Download bucket for an encFilehash, gated like WA Web.
 *
 * @param {object} suki - Baileys socket.
 * @param {Buffer | Uint8Array | string | undefined} fileEncSha256 - Encrypted file hash.
 * @param {number | undefined} maxBuckets - media_conn max_buckets.
 * @returns {Promise<number | undefined>} Bucket, or undefined.
 */
export async function downloadBucket(suki, fileEncSha256, maxBuckets) {
    if (!fileEncSha256) {
        return 0;
    }
    if (!maxBuckets) {
        return undefined;
    }
    const enabled = await getAbProp(suki, 'mms_vcache_aggregation_enabled').catch(() => null);
    if (!enabled) {
        return undefined;
    }
    const base64 = typeof fileEncSha256 === 'string'
        ? fileEncSha256
        : Buffer.from(fileEncSha256).toString('base64');
    return base64Modulo(base64, maxBuckets) + 100;
}

function children(node) {
    return Array.isArray(node?.content) ? node.content : [];
}

/**
 * Fetch and parse the media_conn IQ the way WA Web does,
 * keeping auth_ttl, max_buckets, and host buckets that
 * Baileys' refreshMediaConn discards. The auth value itself
 * is never returned.
 *
 * @param {object} suki - Baileys socket.
 * @returns {Promise<object>} Media-conn metadata.
 */
export async function probeMediaConn(suki) {
    const result = await suki.query({
        tag: 'iq',
        attrs: {
            id: suki.generateMessageTag(),
            type: 'set',
            xmlns: 'w:m',
            to: 's.whatsapp.net',
        },
        content: [{ tag: 'media_conn', attrs: {} }],
    }, 20000);
    const conn = children(result).find((entry) => entry?.tag === 'media_conn');
    if (!conn) {
        return { found: false };
    }
    const hosts = children(conn)
        .filter((entry) => entry?.tag === 'host')
        .map((host) => {
            const buckets = children(host).find((entry) => entry?.tag === 'download_buckets');
            return {
                hostname: host.attrs?.hostname,
                fallback: host.attrs?.type === 'fallback',
                buckets: buckets ? children(buckets).map((entry) => entry.tag) : [],
                upload: children(host).find((entry) => entry?.tag === 'upload')?.attrs,
                download: children(host).find((entry) => entry?.tag === 'download')?.attrs,
            };
        });
    return {
        found: true,
        authTtl: conn.attrs?.auth_ttl !== undefined ? Number(conn.attrs.auth_ttl) : undefined,
        ttl: conn.attrs?.ttl !== undefined ? Number(conn.attrs.ttl) : undefined,
        maxBuckets: conn.attrs?.max_buckets !== undefined ? Number(conn.attrs.max_buckets) : undefined,
        hosts,
    };
}

/**
 * Classify a DASH manifest body like WA Web's fetcher.
 *
 * @param {string} body - Response text.
 * @returns {string} NOT_READY, OK, or PARSE_ERROR.
 */
export function classifyManifestBody(body) {
    const trimmed = String(body ?? '').trim();
    if (trimmed === '' || trimmed === '{}') {
        return 'NOT_READY';
    }
    const stripped = trimmed
        .replace(/^<\?xml[^>]*\?>/, '')
        .replace(/^<!--[\s\S]*?-->/, '')
        .replace(/^<!DOCTYPE[^>]*>/i, '')
        .trimStart();
    return stripped.startsWith('<MPD') || stripped.includes('<MPD') ? 'OK' : 'PARSE_ERROR';
}

/**
 * List Representations of the first Period, metadata only.
 *
 * @param {string} body - MPD text.
 * @returns {object[]} Representation summaries.
 */
export function parseRepresentations(body) {
    const representations = [];
    const adaptationSets = String(body).split(/<AdaptationSet\b/).slice(1);
    for (const set of adaptationSets) {
        const setAttrs = set.slice(0, set.indexOf('>'));
        const setCodecs = /codecs="([^"]*)"/.exec(setAttrs)?.[1];
        const setMime = /mimeType="([^"]*)"/.exec(setAttrs)?.[1];
        for (const chunk of set.split(/<Representation\b/).slice(1)) {
            const attrs = chunk.slice(0, chunk.indexOf('>'));
            const pick = (name) => new RegExp(`${name}="([^"]*)"`).exec(attrs)?.[1];
            const baseUrl = /<BaseURL>([^<]*)<\/BaseURL>/.exec(chunk)?.[1];
            representations.push({
                id: pick('id'),
                bandwidth: pick('bandwidth') !== undefined ? Number(pick('bandwidth')) : undefined,
                mimeType: pick('mimeType') ?? setMime,
                codecs: pick('codecs') ?? setCodecs,
                width: pick('width') !== undefined ? Number(pick('width')) : undefined,
                height: pick('height') !== undefined ? Number(pick('height')) : undefined,
                baseUrlHost: baseUrl ? urlShape(baseUrl)?.host : undefined,
            });
        }
    }
    return representations;
}

/**
 * Fetch a server-minted DASH manifest once and classify it.
 * Only ever called after dashManifestVerdict passes.
 *
 * @param {string} url - Server-minted manifest URL.
 * @returns {Promise<object>} Fetch classification.
 */
export async function fetchDashManifest(url) {
    const response = await fetch(url, {
        signal: AbortSignal.timeout(MANIFEST_TIMEOUT_MS),
        redirect: 'error',
    });
    const text = (await response.text()).slice(0, MANIFEST_MAX_BYTES);
    const kind = response.ok ? classifyManifestBody(text) : `HTTP ${response.status}`;
    return {
        kind,
        bytes: text.length,
        representations: kind === 'OK' ? parseRepresentations(text) : [],
    };
}
