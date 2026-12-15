/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { randomUUID } from 'node:crypto';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { BotError } from './errors.js';
import { resolveBotPath } from './saved-files.js';

const TMP_DIR = 'calls/tmp';

const DIRECT_DOWNLOAD_REWRITES = [
    { host: 'tmpfiles.org', pattern: /^\/([^/]+)\/([^/]+)$/, replacement: '/dl/$1/$2' },
];

function rewriteDirectDownload(url) {
    for (const rule of DIRECT_DOWNLOAD_REWRITES) {
        if (url.hostname === rule.host) {
            const rewritten = url.pathname.replace(rule.pattern, rule.replacement);
            if (rewritten !== url.pathname) {
                url.pathname = rewritten;
            }
        }
    }
    return url;
}

function isWebPageType(contentType) {
    const type = String(contentType ?? '').split(';', 1)[0].trim().toLowerCase();
    return type.startsWith('text/') || type === 'application/json' || type === 'application/xml' || type === 'application/xhtml+xml';
}

function looksLikeHtml(data) {
    const head = data.subarray(0, 64).toString('utf8').replace(/^\uFEFF/, '').trimStart().toLowerCase();
    return head.startsWith('<');
}

function positiveNumber(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function noop() {
}

function isReadable(value) {
    return value !== null && typeof value === 'object' && typeof value.pipe === 'function';
}

/**
 * @typedef {object} MediaSpec
 * @property {'file' | 'url' | 'quoted' | 'stream'} kind - Where the media comes from.
 * @property {string} [value] - Bot-relative path for `file`, absolute URL for `url`.
 * @property {Readable | Buffer} [input] - Direct input for `stream`.
 * @property {boolean} [raw] - True when `input` is s16le mono 16 kHz PCM.
 */

/**
 * @typedef {object} MediaSourceDeps
 * @property {number} [maxBytes] - Cap for URL downloads; defaults to 100 MB.
 * @property {(type: 'buffer' | 'stream') => Promise<Buffer | Readable>} [downloadQuoted] - Download of the quoted message's media.
 */

/**
 * @typedef {object} ResolvedMedia
 * @property {string | Readable} input - Path for FFmpeg to read, or a stream it reads.
 * @property {boolean} raw - True when the input is raw PCM and must skip FFmpeg decoding.
 * @property {() => void | Promise<void>} cleanup - Releases the input; safe to call more than once.
 */

function byteLimitStream(maxBytes, onLimit) {
    let seen = 0;
    const stream = new PassThrough({
        transform(chunk, _encoding, callback) {
            seen += chunk.length;
            if (seen > maxBytes) {
                callback(new BotError('media-too-large', `media melebihi batas ${Math.round(maxBytes / 1024 / 1024)} MB`));
                return;
            }
            callback(null, chunk);
        },
    });
    stream.on('error', onLimit);
    return stream;
}

async function writeTempFile(data) {
    const dir = join(resolve(), TMP_DIR);
    await mkdir(dir, { recursive: true });
    const path = join(dir, randomUUID());
    try {
        await writeFile(path, data);
    } catch (error) {
        await unlink(path).catch(noop);
        throw error;
    }
    let cleaned = false;
    return {
        path,
        cleanup: async () => {
            if (cleaned) {
                return;
            }
            cleaned = true;
            await unlink(path).catch(noop);
        },
    };
}

async function resolveUrl(spec, mediaKind, maxBytes) {
    let url;
    try {
        url = new URL(spec.value);
    } catch {
        throw new BotError('media-url', 'URL media tidak valid');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new BotError('media-url', 'URL media harus http atau https');
    }
    rewriteDirectDownload(url);
    let response;
    try {
        response = await fetch(url);
    } catch (error) {
        throw new BotError('media-fetch', 'media dari URL tidak bisa diunduh', { cause: error });
    }
    if (!response.ok || response.body === null) {
        throw new BotError('media-fetch', `media dari URL tidak bisa diunduh (HTTP ${response.status})`);
    }
    if (isWebPageType(response.headers.get('content-type'))) {
        throw new BotError('media-webpage', 'URL mengembalikan halaman web, bukan file media langsung; pakai link download langsung');
    }
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) {
        throw new BotError('media-too-large', `media melebihi batas ${Math.round(maxBytes / 1024 / 1024)} MB`);
    }
    if (mediaKind === 'video') {
        const chunks = [];
        let seen = 0;
        try {
            for await (const chunk of response.body) {
                seen += chunk.length;
                if (seen > maxBytes) {
                    throw new BotError('media-too-large', `media melebihi batas ${Math.round(maxBytes / 1024 / 1024)} MB`);
                }
                chunks.push(Buffer.from(chunk));
            }
        } catch (error) {
            if (error instanceof BotError) {
                throw error;
            }
            throw new BotError('media-fetch', 'media dari URL tidak bisa diunduh', { cause: error });
        }
        const data = Buffer.concat(chunks);
        if (looksLikeHtml(data)) {
            throw new BotError('media-webpage', 'URL mengembalikan halaman web, bukan file media langsung; pakai link download langsung');
        }
        const temp = await writeTempFile(data);
        return { input: temp.path, raw: false, cleanup: temp.cleanup };
    }
    const counted = byteLimitStream(maxBytes, noop);
    const source = Readable.fromWeb(response.body);
    source.on('error', (error) => counted.destroy(error));
    source.pipe(counted);
    let cleaned = false;
    return {
        input: counted,
        raw: false,
        cleanup: () => {
            if (cleaned) {
                return;
            }
            cleaned = true;
            counted.destroy();
            response.body.cancel().catch(noop);
        },
    };
}

/**
 * Resolve one media source into an input the call players accept.
 * File paths stay inside the bot directory through the same guard
 * `.save` uses. URL downloads are capped and web pages are rejected;
 * video from a URL or a quoted message is staged to a temp file because the video
 * player reads from a path. The caller owns the returned cleanup
 * once resolution succeeds; resolution failures clean up after
 * themselves.
 *
 * @param {MediaSpec} spec - Normalized source description.
 * @param {'audio' | 'video'} mediaKind - Which player consumes the input.
 * @param {MediaSourceDeps} [deps] - Size cap and quoted-media download.
 * @returns {Promise<ResolvedMedia>} Input plus its cleanup.
 */
export async function resolveMediaSource(spec, mediaKind, deps = {}) {
    const maxBytes = positiveNumber(deps.maxBytes, 100 * 1024 * 1024);
    if (spec?.kind === 'file') {
        const target = resolveBotPath(spec.value ?? '');
        if (target === undefined) {
            throw new BotError('media-path', 'jalur media tidak valid; harus di dalam folder bot, tanpa .. atau jalur absolut');
        }
        const info = await stat(target).catch(() => null);
        if (info === null || !info.isFile()) {
            throw new BotError('media-missing', 'file media tidak ditemukan');
        }
        return { input: target, raw: false, cleanup: noop };
    }
    if (spec?.kind === 'url') {
        return resolveUrl(spec, mediaKind, maxBytes);
    }
    if (spec?.kind === 'quoted') {
        if (typeof deps.downloadQuoted !== 'function') {
            throw new BotError('media-quoted', 'tidak ada media yang di-reply');
        }
        if (mediaKind === 'video') {
            const data = await deps.downloadQuoted('buffer');
            if (!Buffer.isBuffer(data)) {
                throw new BotError('media-quoted', 'media yang di-reply tidak bisa dibaca');
            }
            const temp = await writeTempFile(data);
            return { input: temp.path, raw: false, cleanup: temp.cleanup };
        }
        const stream = await deps.downloadQuoted('stream');
        if (!isReadable(stream)) {
            throw new BotError('media-quoted', 'media yang di-reply tidak bisa dibaca');
        }
        let cleaned = false;
        return {
            input: stream,
            raw: false,
            cleanup: () => {
                if (cleaned) {
                    return;
                }
                cleaned = true;
                stream.destroy();
            },
        };
    }
    if (spec?.kind === 'stream') {
        if (Buffer.isBuffer(spec.input)) {
            return {
                input: Readable.from([spec.input]),
                raw: spec.raw === true,
                cleanup: noop,
            };
        }
        if (isReadable(spec.input)) {
            return { input: spec.input, raw: spec.raw === true, cleanup: noop };
        }
        throw new BotError('media-spec', 'sumber media tidak dikenal');
    }
    throw new BotError('media-spec', 'sumber media tidak dikenal');
}
