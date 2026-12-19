/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { loadScraper } from '../../scrapers/index.js';
import {
    buildMediaCaption,
    convertToMp3,
    fetchBytes,
    findUrl,
    sendAlbum,
    setProcessing,
} from '../../lib/media-helpers.js';
import { buildMotionParts, sendMotionAlbum, sendMotionPhoto } from '../../lib/motion-photo.js';

const TIKTOK_URL_PATTERN = /https?:\/\/(?:vt\.tiktok\.com|(?:www\.)?tiktok\.com)\/[^\s]+/i;

/**
 * Resolve the audio version: the site's MP3 link first, then an ffmpeg
 * conversion of video bytes that were already downloaded. Null when
 * neither source produces audio.
 *
 * @param {string|null|undefined} audioUrl - MP3 link from the result page.
 * @param {Buffer|null} [fallbackBytes] - Video bytes already downloaded.
 * @returns {Promise<Buffer|null>} MP3 bytes, or null.
 */
async function resolveAudio(audioUrl, fallbackBytes = null) {
    if (audioUrl) {
        try {
            return await fetchBytes(audioUrl);
        } catch {
            // Fall through to the conversion below.
        }
    }
    if (fallbackBytes) {
        try {
            return await convertToMp3(fallbackBytes);
        } catch {
            // Reported by the caller.
        }
    }
    return null;
}

/**
 * Send the audio version after the main media, or a short note when
 * no audio could be produced.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {string|null|undefined} audioUrl - MP3 link from the result page.
 * @param {Buffer|null} fallbackBytes - Video bytes already downloaded.
 */
async function sendAudio(m, audioUrl, fallbackBytes, prefetched = undefined) {
    const audio = prefetched !== undefined ? prefetched ?? await resolveAudio(null, fallbackBytes) : await resolveAudio(audioUrl, fallbackBytes);
    if (audio) {
        // The bytes are MP3 (site link or ffmpeg conversion), so the
        // label must be audio/mpeg; audio/mp4 makes WhatsApp fail to
        // load the file.
        await m.reply({ audio, mimetype: 'audio/mpeg' });
    } else {
        await m.reply('Versi audionya gagal dibuat.');
    }
}

/**
 * Caption from the result details: handle or author, plus the duration
 * for videos or the photo count for slides. Empty when nothing is known.
 *
 * @param {{author:string|null, handle:string|null, duration:string|null}} details - Parsed result details.
 * @param {string|null} [extra] - Extra caption part, such as the photo count.
 * @returns {string|undefined} The caption, or undefined when empty.
 */
function buildCaption(details, extra = null) {
    const parts = [];
    if (details?.handle || details?.author) {
        parts.push(details.handle ?? details.author);
    }
    if (details?.duration) {
        parts.push(`Durasi ${details.duration}`);
    }
    if (extra) {
        parts.push(extra);
    }
    return parts.length > 0 ? parts.join(' • ') : undefined;
}

/**
 * Video caption: the post's own caption text first, then an info line
 * with handle, duration, and stats. The info line is always kept; when
 * the whole caption would exceed the limit, the caption text is cut
 * with an ellipsis. Without caption text, only the info line remains.
 *
 * @param {{author:string|null, handle:string|null, duration:string|null, caption:string|null, stats:{likes:string|null, comments:string|null, shares:string|null}}} details - Parsed result details.
 * @returns {string|undefined} The caption, or undefined when empty.
 */
function buildVideoCaption(details) {
    const infoParts = [];
    if (details?.handle || details?.author) {
        infoParts.push(details.handle ?? details.author);
    }
    if (details?.duration) {
        infoParts.push(`Durasi ${details.duration}`);
    }
    const stats = details?.stats;
    if (stats?.likes) {
        infoParts.push(`Suka ${stats.likes}`);
    }
    if (stats?.comments) {
        infoParts.push(`Komentar ${stats.comments}`);
    }
    if (stats?.shares) {
        infoParts.push(`Dibagikan ${stats.shares}`);
    }
    return buildMediaCaption(details?.caption, infoParts.join(' • '));
}


/**
 * Build a slideshow from the downloaded photos and the post audio:
 * the render service output stutters in WhatsApp's player.
 *
 * @param {Buffer[]} photos - Photo bytes in post order.
 * @param {Buffer} audio - Audio bytes.
 * @param {number} secondsPerPhoto - Display time per photo.
 * @returns {Promise<Buffer>} MP4 bytes.
 */
async function buildSlideshow(photos, audio, secondsPerPhoto) {
    const dir = await mkdtemp(join(tmpdir(), 'itsuki-slideshow-'));
    try {
        for (const [index, photo] of photos.entries()) {
            await writeFile(join(dir, `photo-${index}.jpg`), photo);
        }
        const audioFile = join(dir, 'audio.mp3');
        const output = join(dir, 'out.mp4');
        await writeFile(audioFile, audio);
        await promisify(execFile)('ffmpeg', [
            '-y', '-framerate', `1/${secondsPerPhoto}`, '-i', join(dir, 'photo-%d.jpg'), '-i', audioFile,
            '-vf', 'scale=720:720:force_original_aspect_ratio=decrease,pad=720:720:(ow-iw)/2:(oh-ih)/2,format=yuv420p',
            '-r', '10', '-vsync', 'cfr',
            '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '32',
            '-g', '20', '-bf', '0', '-threads', '1',
            '-c:a', 'aac', '-shortest', '-movflags', '+faststart',
            output,
        ], { timeout: 300_000 });
        return await readFile(output);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

/**
 * Walk the top-level MP4 boxes in a buffer (a head slice is enough
 * when the moov box sits at the front). Returns the box types in
 * order plus the moov box bytes when fully inside the buffer. The
 * codec tag lives in moov, so searching raw head bytes is wrong
 * when moov sits at the end: the head is then mdat payload, where
 * a codec-looking string is coincidence.
 *
 * @param {Buffer} bytes - Full file or head slice.
 * @returns {{types: string[], moov: Buffer|null}}
 */
function topLevelBoxes(bytes) {
    const types = [];
    const boxes = [];
    let moov = null;
    let offset = 0;
    while (offset + 8 <= bytes.length) {
        let size = bytes.readUInt32BE(offset);
        const type = bytes.toString('latin1', offset + 4, offset + 8);
        let header = 8;
        if (size === 1) {
            if (offset + 16 > bytes.length) {
                break;
            }
            size = Number(bytes.readBigUInt64BE(offset + 8));
            header = 16;
        } else if (size === 0) {
            size = bytes.length - offset;
        }
        if (size < header) {
            break;
        }
        types.push(type);
        boxes.push({ type, offset, size });
        if (type === 'moov' && offset + size <= bytes.length) {
            moov = bytes.subarray(offset, offset + size);
        }
        if (offset + size > bytes.length) {
            break;
        }
        offset += size;
    }
    return { types, moov, boxes };
}

/**
 * Whether remux output is a plausible MP4: ftyp, moov, and
 * mdat boxes all present. ffmpeg exiting cleanly on a damaged
 * input can still leave a truncated or header-only file, and
 * sending that would replace a playable download with a
 * broken one, so every remux result is checked before it
 * replaces the original bytes.
 *
 * @param {Buffer} bytes - Candidate MP4 bytes.
 * @returns {boolean} True when the top-level shape is sane.
 */
function looksLikeMp4(bytes) {
    if (!bytes || bytes.length < 1024) {
        return false;
    }
    const { types } = topLevelBoxes(bytes);
    return types.includes('ftyp') && types.includes('moov') && types.includes('mdat');
}

function moovIsHevc(moov) {
    const text = moov.toString('latin1');
    return text.includes('hvc1') || text.includes('hev1');
}

function isHevcVideo(bytes) {
    const { moov } = topLevelBoxes(bytes);
    return moov ? moovIsHevc(moov) : false;
}

async function fetchRange(url, range) {
    const res = await fetch(url, {
        headers: { Range: range },
        signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok || !res.body) {
        return null;
    }
    const wantedStart = Number(range.match(/^bytes=(\d+)-/)?.[1] ?? 0);
    const contentRange = res.headers.get('content-range');
    if (wantedStart > 0 && Number(contentRange?.match(/^bytes (\d+)-/)?.[1]) !== wantedStart) {
        await res.body.cancel().catch(() => {});
        return null;
    }
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    while (total < 1024 * 1024) {
        const { done, value } = await reader.read();
        if (done) {
            break;
        }
        chunks.push(value);
        total += value.length;
    }
    await reader.cancel().catch(() => {});
    return { bytes: Buffer.concat(chunks), contentRange: res.headers.get('content-range') };
}

/**
 * Resolution and halved-timing flag from a moov box that sits
 * fully inside the probed head slice. The halved flag is the
 * same exact pattern fixHalvedHeaderDurations repairs: mvhd
 * and every mdhd claim half the sample timeline. That repair
 * makes the file valid, but the MusicalDown HD rendition
 * carrying it is also a far heavier encode than the clean
 * rendition of the same post, so source selection below
 * prefers a clean rendition at the same resolution instead
 * of repairing the heavy one.
 *
 * @param {Buffer} bytes - Head slice containing the whole moov.
 * @returns {{width: number, height: number, halved: boolean}|null}
 */
export function moovInfo(bytes) {
    try {
        const { boxes } = topLevelBoxes(bytes);
        const moov = boxes.find((box) => box.type === 'moov');
        if (!moov || moov.offset + moov.size > bytes.length) {
            return null;
        }
        const moovHeader = bytes.readUInt32BE(moov.offset) === 1 ? 16 : 8;
        const children = childBoxes(bytes, moov.offset + moovHeader, moov.offset + moov.size);
        const mvhdBox = children.find((box) => box.type === 'mvhd');
        const mvhd = mvhdBox ? headerDuration(bytes, mvhdBox) : null;
        let width = 0;
        let height = 0;
        let movieTarget = 0;
        const tracks = [];
        for (const trak of children.filter((box) => box.type === 'trak')) {
            const range = { start: trak.offset + trak.header, end: trak.offset + trak.size };
            const tkhd = childBoxes(bytes, range.start, range.end)
                .find((box) => box.type === 'tkhd');
            if (tkhd) {
                const end = tkhd.offset + tkhd.size;
                width = Math.max(width, bytes.readUInt32BE(end - 8) >> 16);
                height = Math.max(height, bytes.readUInt32BE(end - 4) >> 16);
                const body = tkhd.offset + tkhd.header;
                const duration = bytes[body] === 1
                    ? Number(bytes.readBigUInt64BE(body + 28))
                    : bytes.readUInt32BE(body + 20);
                movieTarget = Math.max(movieTarget, duration);
            }
            const mdia = findBox(bytes, range.start, range.end, ['mdia']);
            const stbl = findBox(bytes, range.start, range.end, ['mdia', 'minf', 'stbl']);
            if (!mdia || !stbl) {
                return { width, height, halved: false };
            }
            const mdhdBox = childBoxes(bytes, mdia.start, mdia.end)
                .find((box) => box.type === 'mdhd');
            const mdhd = mdhdBox ? headerDuration(bytes, mdhdBox) : null;
            const stts = childBoxes(bytes, stbl.start, stbl.end)
                .find((box) => box.type === 'stts');
            if (!mdhd || !stts) {
                return { width, height, halved: false };
            }
            const body = stts.offset + stts.header;
            const count = bytes.readUInt32BE(body + 4);
            if (body + 8 + count * 8 > stts.offset + stts.size) {
                return { width, height, halved: false };
            }
            let sttsTotal = 0;
            for (let index = 0; index < count; index++) {
                sttsTotal += bytes.readUInt32BE(body + 8 + index * 8)
                    * bytes.readUInt32BE(body + 12 + index * 8);
            }
            tracks.push({ mdhd, sttsTotal });
        }
        const halved = Boolean(mvhd && mvhd.duration > 0 && tracks.length > 0
            && movieTarget > 0
            && Math.abs(movieTarget - mvhd.duration * 2) <= 2
            && tracks.every(({ mdhd, sttsTotal }) => mdhd.duration > 0
                && Math.abs(sttsTotal - mdhd.duration * 2) <= Math.max(2, sttsTotal * 0.01)));
        return { width, height, halved };
    } catch {
        return null;
    }
}

/**
 * Probe the head of a video link: total size from the content
 * range, and the codec, resolution, and halved-timing flag
 * when moov sits at the front. When mdat comes first, moov is
 * at the end and only the tail probe can tell the codec; that
 * probe runs while the download is already in flight, since a
 * cold tail range can take seconds on its own and must not
 * serialize ahead of the download.
 *
 * @param {string} url - Video link.
 * @returns {Promise<{size: number|null, hevc: boolean|null, width: number, height: number, halved: boolean}>}
 *   hevc is null when the tail still has to be probed.
 */
export async function probeVideoHead(url) {
    const empty = { size: null, hevc: false, width: 0, height: 0, halved: false };
    try {
        const head = await fetchRange(url, 'bytes=0-1048575');
        if (!head) {
            return empty;
        }
        const total = Number(head.contentRange?.split('/')[1]);
        const size = Number.isFinite(total) && total > 0 ? total : null;
        const { types, moov } = topLevelBoxes(head.bytes);
        if (moov) {
            const info = moovInfo(head.bytes);
            return {
                size,
                hevc: moovIsHevc(moov),
                width: info?.width ?? 0,
                height: info?.height ?? 0,
                halved: info?.halved ?? false,
            };
        }
        if (!size || size <= head.bytes.length) {
            return { ...empty, size };
        }
        return { ...empty, size, hevc: null };
    } catch {
        return empty;
    }
}

/**
 * Locate a complete moov box inside a tail slice that starts
 * mid-mdat. A candidate must fit the slice exactly enough to
 * hold mvhd and trak children, so payload bytes that merely
 * contain the string cannot pass.
 *
 * @param {Buffer} bytes - Tail slice.
 * @returns {Buffer|null} The moov box, or null.
 */
export function moovInTail(bytes) {
    let found = null;
    for (let offset = 0; offset + 8 <= bytes.length; offset++) {
        if (bytes.toString('latin1', offset + 4, offset + 8) !== 'moov') {
            continue;
        }
        const size = bytes.readUInt32BE(offset);
        if (size < 8 || offset + size > bytes.length) {
            continue;
        }
        const box = bytes.subarray(offset, offset + size);
        const text = box.toString('latin1');
        if (text.includes('mvhd') && text.includes('trak')) {
            found = box;
        }
    }
    return found;
}

async function probeVideoTail(url, size) {
    try {
        const tail = await fetchRange(url, `bytes=${Math.max(0, size - 1024 * 1024)}-`);
        if (!tail) {
            return { hevc: false, info: null };
        }
        const moov = moovInTail(tail.bytes);
        // No complete moov in the tail slice means the codec is
        // unknown, not HEVC: searching the raw tail would scan
        // mdat payload, where an hvc1-looking string is
        // coincidence and would wrongly demote an H.264 HD
        // download to the lower rendition. The post-download
        // isHevcVideo check on the full bytes still catches a
        // real HEVC file.
        return {
            hevc: moov ? moovIsHevc(moov) : false,
            info: moov ? moovInfo(moov) : null,
        };
    } catch {
        return { hevc: false, info: null };
    }
}

/**
 * Move the moov box to the front by stream-copy remux when it
 * sits behind mdat. WhatsApp's player cannot start streaming a
 * moov-at-end file and rejects it outright on a slow connection,
 * even for plain H.264 HD. Copy keeps codec, resolution, and
 * audio untouched, so the HD badge and quality stay. Fail-soft:
 * the original bytes go out when the remux fails.
 *
 * @param {Buffer} bytes - Downloaded MP4 bytes.
 * @returns {Promise<Buffer>} Faststart bytes, or the original.
 */
const MP4_CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf', 'udta']);

/**
 * Shift every stco/co64 chunk offset inside moov by the moov
 * size, which is how far mdat moves when moov jumps ahead of
 * it. Returns false on any shape that is not fully understood,
 * so the caller can fall back to the ffmpeg remux.
 *
 * @param {Buffer} moov - Writable copy of the moov box.
 * @param {number} shift - Bytes mdat moves forward.
 * @param {number} mdatStart - Original mdat payload range start.
 * @param {number} mdatEnd - Original mdat payload range end.
 * @returns {boolean} True when every offset was patched.
 */
function patchChunkOffsets(moov, shift, mdatStart, mdatEnd) {
    let patched = 0;
    const walk = (start, end) => {
        let offset = start;
        while (offset + 8 <= end) {
            let size = moov.readUInt32BE(offset);
            const type = moov.toString('latin1', offset + 4, offset + 8);
            let header = 8;
            if (size === 1) {
                if (offset + 16 > end) {
                    return false;
                }
                size = Number(moov.readBigUInt64BE(offset + 8));
                header = 16;
            } else if (size === 0) {
                size = end - offset;
            }
            if (size < header || offset + size > end) {
                return false;
            }
            if (MP4_CONTAINERS.has(type)) {
                if (!walk(offset + header, offset + size)) {
                    return false;
                }
            } else if (type === 'stco' || type === 'co64') {
                const entryBytes = type === 'stco' ? 4 : 8;
                if (offset + header + 8 > offset + size) {
                    return false;
                }
                const count = moov.readUInt32BE(offset + header + 4);
                if (offset + header + 8 + count * entryBytes !== offset + size) {
                    return false;
                }
                for (let index = 0; index < count; index++) {
                    const at = offset + header + 8 + index * entryBytes;
                    const value = entryBytes === 4
                        ? moov.readUInt32BE(at)
                        : Number(moov.readBigUInt64BE(at));
                    if (value < mdatStart || value >= mdatEnd) {
                        return false;
                    }
                    if (entryBytes === 4) {
                        if (value + shift > 0xffffffff) {
                            return false;
                        }
                        moov.writeUInt32BE(value + shift, at);
                    } else {
                        moov.writeBigUInt64BE(BigInt(value + shift), at);
                    }
                    patched++;
                }
            }
            offset += size;
        }
        return offset === end;
    };
    return walk(8, moov.length) && patched > 0;
}

/**
 * Move moov ahead of mdat in memory: one buffer copy and the
 * chunk-offset patch, no disk round trip and no ffmpeg spawn.
 * Null when the box layout is not the plain
 * ftyp/free/mdat/moov shape this understands.
 *
 * @param {Buffer} bytes - Downloaded MP4 bytes.
 * @returns {Buffer|null} Faststart bytes, or null.
 */
function moveMoovToFront(bytes) {
    const { boxes } = topLevelBoxes(bytes);
    const mdatIndex = boxes.findIndex((box) => box.type === 'mdat');
    const moovIndex = boxes.findIndex((box) => box.type === 'moov');
    if (mdatIndex === -1 || moovIndex !== mdatIndex + 1) {
        return null;
    }
    const mdat = boxes[mdatIndex];
    const moovBox = boxes[moovIndex];
    if (moovBox.offset + moovBox.size > bytes.length) {
        return null;
    }
    const moov = Buffer.from(bytes.subarray(moovBox.offset, moovBox.offset + moovBox.size));
    if (!patchChunkOffsets(moov, moovBox.size, mdat.offset, mdat.offset + mdat.size)) {
        return null;
    }
    return Buffer.concat([
        bytes.subarray(0, mdat.offset),
        moov,
        bytes.subarray(mdat.offset, moovBox.offset),
        bytes.subarray(moovBox.offset + moovBox.size),
    ]);
}

export async function ensureFaststart(bytes) {
    const { types } = topLevelBoxes(bytes);
    const moovAt = types.indexOf('moov');
    const mdatAt = types.indexOf('mdat');
    if (moovAt !== -1 && (mdatAt === -1 || moovAt < mdatAt)) {
        return bytes;
    }
    if (mdatAt === -1) {
        return bytes;
    }
    const moved = moveMoovToFront(bytes);
    if (moved) {
        return moved;
    }
    const dir = await mkdtemp(join(tmpdir(), 'itsuki-faststart-'));
    try {
        const input = join(dir, 'in.mp4');
        const output = join(dir, 'out.mp4');
        await writeFile(input, bytes);
        await promisify(execFile)('ffmpeg', [
            '-y', '-i', input, '-c', 'copy', '-movflags', '+faststart', output,
        ], { timeout: 120_000 });
        const remuxed = await readFile(output);
        return looksLikeMp4(remuxed) ? remuxed : bytes;
    } catch {
        return bytes;
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

/**
 * Child boxes of a container range, as {type, offset, size,
 * header} in file order. Empty on any malformed shape.
 *
 * @param {Buffer} bytes - Whole file.
 * @param {number} start - Range start.
 * @param {number} end - Range end.
 * @returns {Array<{type: string, offset: number, size: number, header: number}>}
 */
function childBoxes(bytes, start, end) {
    const boxes = [];
    let offset = start;
    while (offset + 8 <= end) {
        let size = bytes.readUInt32BE(offset);
        const type = bytes.toString('latin1', offset + 4, offset + 8);
        let header = 8;
        if (size === 1) {
            if (offset + 16 > end) {
                return [];
            }
            size = Number(bytes.readBigUInt64BE(offset + 8));
            header = 16;
        } else if (size === 0) {
            size = end - offset;
        }
        if (size < header || offset + size > end) {
            return [];
        }
        boxes.push({ type, offset, size, header });
        offset += size;
    }
    return offset === end ? boxes : [];
}

function findBox(bytes, start, end, path) {
    let range = { start, end };
    for (const wanted of path) {
        const box = childBoxes(bytes, range.start, range.end)
            .find((child) => child.type === wanted);
        if (!box) {
            return null;
        }
        range = { start: box.offset + box.header, end: box.offset + box.size };
    }
    return range;
}

/**
 * Whether an audio track carries AAC program config element
 * (PCE, element id 5) samples. The HD muxer sometimes ends the
 * first audio track with PCE samples that redefine the channel
 * layout to LFE+LFE2; WhatsApp's player then rejects the whole
 * file as broken after the download finishes, even though the
 * video itself is plain H.264. The duplicate audio tracks in
 * the same file carry no PCE and decode clean.
 *
 * @param {Buffer} bytes - Whole file.
 * @param {{start: number, end: number}} trak - Track box range.
 * @returns {boolean} True when a PCE sample is present.
 */
function audioTrackHasPce(bytes, trak) {
    const stbl = findBox(bytes, trak.start, trak.end, ['mdia', 'minf', 'stbl']);
    if (!stbl) {
        return false;
    }
    let sizes = [];
    let chunkOffsets = [];
    let samplesPerChunk = [];
    for (const box of childBoxes(bytes, stbl.start, stbl.end)) {
        const body = box.offset + box.header;
        if (box.type === 'stsz' && body + 12 <= box.offset + box.size) {
            const sampleSize = bytes.readUInt32BE(body + 4);
            const count = bytes.readUInt32BE(body + 8);
            if (sampleSize > 0) {
                sizes = Array(count).fill(sampleSize);
            } else if (body + 12 + count * 4 <= box.offset + box.size) {
                sizes = Array.from({ length: count }, (_, index) =>
                    bytes.readUInt32BE(body + 12 + index * 4));
            }
        } else if ((box.type === 'stco' || box.type === 'co64')
            && body + 8 <= box.offset + box.size) {
            const entryBytes = box.type === 'stco' ? 4 : 8;
            const count = bytes.readUInt32BE(body + 4);
            if (body + 8 + count * entryBytes <= box.offset + box.size) {
                chunkOffsets = Array.from({ length: count }, (_, index) => {
                    const at = body + 8 + index * entryBytes;
                    return entryBytes === 4
                        ? bytes.readUInt32BE(at)
                        : Number(bytes.readBigUInt64BE(at));
                });
            }
        } else if (box.type === 'stsc' && body + 8 <= box.offset + box.size) {
            const count = bytes.readUInt32BE(body + 4);
            if (body + 8 + count * 12 <= box.offset + box.size) {
                samplesPerChunk = Array.from({ length: count }, (_, index) => ({
                    firstChunk: bytes.readUInt32BE(body + 8 + index * 12),
                    perChunk: bytes.readUInt32BE(body + 12 + index * 12),
                }));
            }
        }
    }
    if (sizes.length === 0 || chunkOffsets.length === 0 || samplesPerChunk.length === 0) {
        return false;
    }
    let sampleIndex = 0;
    for (let chunk = 1; chunk <= chunkOffsets.length; chunk++) {
        let perChunk = 1;
        for (const entry of samplesPerChunk) {
            if (chunk >= entry.firstChunk) {
                perChunk = entry.perChunk;
            }
        }
        let position = chunkOffsets[chunk - 1];
        for (let index = 0; index < perChunk && sampleIndex < sizes.length; index++) {
            if (position < bytes.length && bytes[position] >> 5 === 5) {
                return true;
            }
            position += sizes[sampleIndex];
            sampleIndex++;
        }
    }
    return false;
}

/**
 * When the first audio track carries PCE samples and a later
 * duplicate audio track is clean, remux stream-copy keeping the
 * video and the clean audio track only. Copy keeps the HD
 * video untouched and takes about a tenth of a second. Files
 * whose first audio track is clean go out as downloaded, and
 * any failure falls back to the original bytes.
 *
 * @param {Buffer} bytes - Downloaded MP4 bytes.
 * @returns {Promise<Buffer>} Fixed bytes, or the original.
 */
export async function fixBrokenAudioTrack(bytes) {
    try {
        const { boxes } = topLevelBoxes(bytes);
        const moov = boxes.find((box) => box.type === 'moov');
        if (!moov || moov.offset + moov.size > bytes.length) {
            return bytes;
        }
        const audioPce = [];
        const moovHeader = bytes.readUInt32BE(moov.offset) === 1 ? 16 : 8;
        for (const trak of childBoxes(bytes, moov.offset + moovHeader, moov.offset + moov.size)) {
            if (trak.type !== 'trak') {
                continue;
            }
            const range = { start: trak.offset + trak.header, end: trak.offset + trak.size };
            const hdlr = findBox(bytes, range.start, range.end, ['mdia', 'hdlr']);
            if (!hdlr || bytes.toString('latin1', hdlr.start + 8, hdlr.start + 12) !== 'soun') {
                continue;
            }
            audioPce.push(audioTrackHasPce(bytes, range));
        }
        if (audioPce.length < 2 || !audioPce[0]) {
            return bytes;
        }
        const cleanIndex = audioPce.findIndex((hasPce, index) => index > 0 && !hasPce);
        if (cleanIndex === -1) {
            return bytes;
        }
        const dir = await mkdtemp(join(tmpdir(), 'itsuki-audiotrack-'));
        try {
            const input = join(dir, 'in.mp4');
            const output = join(dir, 'out.mp4');
            await writeFile(input, bytes);
            await promisify(execFile)('ffmpeg', [
                '-y', '-i', input,
                '-map', '0:v:0', '-map', `0:a:${cleanIndex}`,
                '-c', 'copy', '-movflags', '+faststart', output,
            ], { timeout: 120_000 });
            const remuxed = await readFile(output);
            return looksLikeMp4(remuxed) ? remuxed : bytes;
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    } catch {
        return bytes;
    }
}

/**
 * Header duration field of an mvhd/mdhd box, with the offset
 * and width needed to rewrite it. Null on a truncated box.
 *
 * @param {Buffer} bytes - Whole file.
 * @param {{offset: number, size: number, header: number}} box - Box.
 * @returns {{duration: number, at: number, width: number}|null}
 */
function headerDuration(bytes, box) {
    const body = box.offset + box.header;
    const end = box.offset + box.size;
    if (bytes[body] === 1) {
        if (body + 32 > end) {
            return null;
        }
        return {
            duration: Number(bytes.readBigUInt64BE(body + 24)),
            timescale: bytes.readUInt32BE(body + 20),
            at: body + 24,
            width: 8,
        };
    }
    if (body + 20 > end) {
        return null;
    }
    return {
        duration: bytes.readUInt32BE(body + 16),
        timescale: bytes.readUInt32BE(body + 12),
        at: body + 16,
        width: 4,
    };
}

/**
 * Some HD renditions carry mvhd/mdhd durations at exactly half
 * the sample timeline: stts, tkhd, and the edit list all span
 * the full duration, but the header durations claim half of
 * it. Players then report half the length (and double the
 * bitrate) for a file whose packets are correctly timestamped,
 * which stalls playback and status upload handling. The SPS
 * timing is doubled too: it declares twice the real frame
 * rate, so the player paces 30 fps frames as 60 fps and the
 * picture stutters even after a full download. When every
 * track and the movie header show that exact halving, rewrite
 * the header durations from the sample timeline and remux
 * stream-copy with the SPS tick rate halved. No transcode.
 * Anything else goes out as downloaded.
 *
 * @param {Buffer} bytes - Downloaded MP4 bytes.
 * @returns {Promise<Buffer>} Patched bytes, or the original.
 */
export async function fixHalvedHeaderDurations(bytes) {
    try {
        const { boxes } = topLevelBoxes(bytes);
        const moov = boxes.find((box) => box.type === 'moov');
        if (!moov || moov.offset + moov.size > bytes.length) {
            return bytes;
        }
        const moovHeader = bytes.readUInt32BE(moov.offset) === 1 ? 16 : 8;
        const moovChildren = childBoxes(bytes, moov.offset + moovHeader, moov.offset + moov.size);
        const mvhdBox = moovChildren.find((box) => box.type === 'mvhd');
        const mvhd = mvhdBox ? headerDuration(bytes, mvhdBox) : null;
        if (!mvhd || mvhd.duration === 0) {
            return bytes;
        }
        const tracks = [];
        let movieTarget = 0;
        for (const trak of moovChildren.filter((box) => box.type === 'trak')) {
            const range = { start: trak.offset + trak.header, end: trak.offset + trak.size };
            const children = childBoxes(bytes, range.start, range.end);
            const tkhd = children.find((box) => box.type === 'tkhd');
            if (tkhd) {
                const body = tkhd.offset + tkhd.header;
                const duration = bytes[body] === 1
                    ? Number(bytes.readBigUInt64BE(body + 28))
                    : bytes.readUInt32BE(body + 20);
                movieTarget = Math.max(movieTarget, duration);
            }
            const mdia = findBox(bytes, range.start, range.end, ['mdia']);
            const stbl = findBox(bytes, range.start, range.end, ['mdia', 'minf', 'stbl']);
            if (!mdia || !stbl) {
                return bytes;
            }
            const mdhdBox = childBoxes(bytes, mdia.start, mdia.end)
                .find((box) => box.type === 'mdhd');
            const mdhd = mdhdBox ? headerDuration(bytes, mdhdBox) : null;
            const stts = childBoxes(bytes, stbl.start, stbl.end)
                .find((box) => box.type === 'stts');
            if (!mdhd || !stts) {
                return bytes;
            }
            const body = stts.offset + stts.header;
            const count = bytes.readUInt32BE(body + 4);
            if (body + 8 + count * 8 > stts.offset + stts.size) {
                return bytes;
            }
            let sttsTotal = 0;
            let sttsSamples = 0;
            for (let index = 0; index < count; index++) {
                sttsSamples += bytes.readUInt32BE(body + 8 + index * 8);
                sttsTotal += bytes.readUInt32BE(body + 8 + index * 8)
                    * bytes.readUInt32BE(body + 12 + index * 8);
            }
            const hdlr = findBox(bytes, range.start, range.end, ['mdia', 'hdlr']);
            const isVideo = hdlr
                && bytes.toString('latin1', hdlr.start + 8, hdlr.start + 12) === 'vide';
            tracks.push({ mdhd, sttsTotal, sttsSamples, isVideo });
        }
        if (tracks.length === 0 || movieTarget === 0
            || Math.abs(movieTarget - mvhd.duration * 2) > 2
            || !tracks.every(({ mdhd, sttsTotal }) => mdhd.duration > 0
                && Math.abs(sttsTotal - mdhd.duration * 2) <= Math.max(2, sttsTotal * 0.01))) {
            return bytes;
        }
        const patched = Buffer.from(bytes);
        const write = ({ at, width }, value) => {
            if (width === 8) {
                patched.writeBigUInt64BE(BigInt(value), at);
            } else {
                patched.writeUInt32BE(value, at);
            }
        };
        write(mvhd, movieTarget);
        for (const { mdhd, sttsTotal } of tracks) {
            write(mdhd, sttsTotal);
        }
        const video = tracks.find((track) => track.isVideo && track.sttsSamples > 0);
        const fps = video ? video.mdhd.timescale * video.sttsSamples / video.sttsTotal : 0;
        const tickRate = Math.round(fps * 2);
        // h264_metadata only applies to an H.264 stream; on an
        // HEVC halved file (reachable when only the HD link
        // exists) the bitstream filter would fail the remux,
        // so keep the header patch alone there.
        const moovText = bytes.toString('latin1', moov.offset, moov.offset + moov.size);
        if (!Number.isFinite(tickRate) || tickRate < 24 || tickRate > 480
            || !moovText.includes('avc1')) {
            return patched;
        }
        const dir = await mkdtemp(join(tmpdir(), 'itsuki-tickrate-'));
        try {
            const input = join(dir, 'in.mp4');
            const output = join(dir, 'out.mp4');
            await writeFile(input, patched);
            await promisify(execFile)('ffmpeg', [
                '-y', '-i', input, '-map', '0', '-c', 'copy',
                '-bsf:v', `h264_metadata=tick_rate=${tickRate}`,
                '-movflags', '+faststart', output,
            ], { timeout: 120_000 });
            const remuxed = await readFile(output);
            return looksLikeMp4(remuxed) ? remuxed : patched;
        } catch {
            return patched;
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    } catch {
        return bytes;
    }
}

function namedBoxInMoov(bytes, start, end, name) {
    for (let offset = start; offset + 8 <= end; offset++) {
        if (bytes.toString('latin1', offset + 4, offset + 8) !== name) {
            continue;
        }
        const size = bytes.readUInt32BE(offset);
        if (size >= 8 && offset + size <= end) {
            return { offset, size, header: 8 };
        }
    }
    return null;
}

function audioObjectType(bytes, esds) {
    let at = esds.offset + esds.header + 4;
    const end = esds.offset + esds.size;
    const readDescriptor = () => {
        if (at + 2 > end) {
            return null;
        }
        const tag = bytes[at++];
        let length = 0;
        for (let index = 0; index < 4; index++) {
            const byte = bytes[at++];
            length = (length << 7) | (byte & 0x7f);
            if (!(byte & 0x80)) {
                break;
            }
        }
        return { tag, length };
    };
    const es = readDescriptor();
    if (!es || es.tag !== 0x03 || at + 3 > end || bytes[at + 2] !== 0) {
        return null;
    }
    at += 3;
    const decoder = readDescriptor();
    if (!decoder || decoder.tag !== 0x04 || at + 13 > end) {
        return null;
    }
    at += 13;
    const specific = readDescriptor();
    if (!specific || specific.tag !== 0x05 || at >= end) {
        return null;
    }
    return bytes[at] >> 3;
}

/**
 * TikTok's own encode (the clean no-watermark rendition)
 * pairs the HD picture with HE-AAC audio whose packets land
 * at irregular intervals and an H.264 level 5.0 declaration,
 * and WhatsApp's player stutters through it even after a
 * full download. The downloader's re-encodes that play
 * smooth carry regular AAC-LC and level 4.2 instead. Match
 * that shape without touching the picture: stream-copy the
 * video, rewrite the level declaration when the frame fits
 * level 4.2, and re-encode only the audio to AAC-LC.
 * Files already in that shape go out as downloaded. The
 * trigger is the HE-AAC audio alone; a high level
 * declaration by itself is common on ordinary encodes and
 * was never shown to break playback, so those files stay
 * byte-identical.
 *
 * @param {Buffer} bytes - Downloaded MP4 bytes.
 * @returns {Promise<Buffer>} Normalized bytes, or the original.
 */
export async function normalizeForPlayer(bytes) {
    try {
        const { boxes } = topLevelBoxes(bytes);
        const moov = boxes.find((box) => box.type === 'moov');
        if (!moov || moov.offset + moov.size > bytes.length) {
            return bytes;
        }
        const moovHeader = bytes.readUInt32BE(moov.offset) === 1 ? 16 : 8;
        let level = 0;
        let width = 0;
        let height = 0;
        let heAudio = false;
        let hasAudio = false;
        for (const trak of childBoxes(bytes, moov.offset + moovHeader, moov.offset + moov.size)) {
            if (trak.type !== 'trak') {
                continue;
            }
            const range = { start: trak.offset + trak.header, end: trak.offset + trak.size };
            const hdlr = findBox(bytes, range.start, range.end, ['mdia', 'hdlr']);
            const kind = hdlr ? bytes.toString('latin1', hdlr.start + 8, hdlr.start + 12) : '';
            if (kind === 'vide') {
                const tkhd = childBoxes(bytes, range.start, range.end)
                    .find((box) => box.type === 'tkhd');
                if (tkhd) {
                    width = bytes.readUInt32BE(tkhd.offset + tkhd.size - 8) >> 16;
                    height = bytes.readUInt32BE(tkhd.offset + tkhd.size - 4) >> 16;
                }
                const avcC = namedBoxInMoov(bytes, range.start, range.end, 'avcC');
                // namedBoxInMoov scans raw bytes, so require the
                // avcC configurationVersion byte before trusting
                // the level byte; a coincidental 'avcC' string in
                // metadata must not trigger a remux.
                if (avcC && avcC.offset + avcC.header + 4 <= avcC.offset + avcC.size
                    && bytes[avcC.offset + avcC.header] === 1) {
                    level = bytes[avcC.offset + avcC.header + 3];
                }
            } else if (kind === 'soun') {
                hasAudio = true;
                const esds = namedBoxInMoov(bytes, range.start, range.end, 'esds');
                const objectType = esds && bytes.readUInt32BE(esds.offset + esds.header) === 0
                    ? audioObjectType(bytes, esds) : null;
                if (objectType === 5 || objectType === 29) {
                    heAudio = true;
                }
            }
        }
        const lowerLevel = level > 42 && width > 0 && height > 0
            && width * height <= 1920 * 1080;
        // Only the HE-AAC pattern is proven to stutter; a high
        // level declaration alone (common on ordinary 720p
        // encodes) never showed a playback problem, so it must
        // not pull normal videos into a remux. The level
        // rewrite rides along only when the audio already
        // forces normalization.
        if (!hasAudio || !heAudio) {
            return bytes;
        }
        const dir = await mkdtemp(join(tmpdir(), 'itsuki-normalize-'));
        try {
            const input = join(dir, 'in.mp4');
            const output = join(dir, 'out.mp4');
            await writeFile(input, bytes);
            // Every audio track is kept and normalized, not
            // just the first, so a duplicate/commentary track
            // is not silently dropped.
            const args = ['-y', '-i', input, '-map', '0:v:0', '-map', '0:a', '-c:v', 'copy'];
            if (lowerLevel) {
                args.push('-bsf:v', 'h264_metadata=level=4.2');
            }
            args.push('-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', '128k', '-ar', '48000',
                '-movflags', '+faststart', output);
            await promisify(execFile)('ffmpeg', args, { timeout: 120_000 });
            const remuxed = await readFile(output);
            return looksLikeMp4(remuxed) ? remuxed : bytes;
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    } catch {
        return bytes;
    }
}

async function runChecked(m, url) {
    const { downloadLinks } = await loadScraper('musicaldown');
    const result = await downloadLinks(url);
    if (!result.ok) {
        await m.reply(`Gagal mengunduh: ${result.error ?? 'situs tidak mengembalikan tautan.'}`);
        return;
    }
    if (result.images.length > 0) {
        const audioPromise = result.links.audio
            ? fetchBytes(result.links.audio).catch(() => null)
            : Promise.resolve(null);
        const [fetched, liveClips] = await Promise.all([
            Promise.all(result.images.map(async (image) => {
                try {
                    return await fetchBytes(image.href);
                } catch {
                    return null;
                }
            })),
            loadScraper('tikwm')
                .then(({ liveImages }) => liveImages(url))
                .catch(() => []),
        ]);
        const photos = fetched;
        let sent = 0;
        let videoSent = false;
        let motionParentSent = false;
        let motionFailed = false;
        let slideshowBytes = null;
        const canMotion = liveClips.length > 0
            && !m.chat.endsWith('@newsletter') && !m.chat.endsWith('@broadcast');
        if (canMotion) {
            const builtClips = await Promise.all(liveClips.map(async (clipUrl, clipIndex) => {
                try {
                    const clipBytes = await fetchBytes(clipUrl);
                    const built = await buildMotionParts(clipBytes, { needFrame: !photos[clipIndex] }).catch(() => null);
                    return built === null ? null : { built };
                } catch {
                    return null;
                }
            }));
            const items = [];
            const count = Math.max(photos.length, builtClips.length);
            for (let index = 0; index < count; index++) {
                const entry = builtClips[index];
                if (entry) {
                    items.push({
                        frame: photos[index] ?? entry.built.frame,
                        child: entry.built.child,
                        offsetMs: entry.built.offsetMs,
                        seconds: entry.built.seconds,
                        width: entry.built.width,
                        height: entry.built.height,
                    });
                } else if (photos[index]) {
                    items.push({ image: photos[index] });
                }
            }
            if (items.length === 1 && !items[0].image) {
                try {
                    await m.reply({ image: items[0].frame });
                    sent++;
                } catch {
                    // The motion photo below still carries the cover.
                }
                const { motionSent } = await sendMotionPhoto(m, items[0]);
                sent++;
                motionParentSent = true;
                videoSent = motionSent;
                motionFailed = !motionSent;
            } else if (items.length > 0) {
                try {
                    const album = await sendMotionAlbum(m, items);
                    sent = album.sent;
                    motionParentSent = album.sent > 0;
                    videoSent = album.motionSent > 0;
                    motionFailed = album.motionFailed;
                } catch {
                    sent = 0;
                }
            }
            if (sent === 0) {
                for (const item of items) {
                    try {
                        if (item.image) {
                            await m.reply({ image: item.image });
                        } else {
                            const { motionSent } = await sendMotionPhoto(m, item);
                            motionParentSent = true;
                            videoSent = videoSent || motionSent;
                            motionFailed = motionFailed || !motionSent;
                        }
                        sent++;
                    } catch {
                        // One failed item must not stop the rest.
                    }
                }
            }
        } else {
            if (photos.some(Boolean)) {
                try {
                    sent = await sendAlbum(m, photos.filter(Boolean));
                } catch {
                    sent = 0;
                }
                if (sent === 0) {
                    for (const bytes of photos.filter(Boolean)) {
                        try {
                            await m.reply({ image: bytes });
                            sent++;
                        } catch {
                            // One failed photo must not stop the rest.
                        }
                    }
                }
            }
            const slideshowAttempted = Boolean(result.slides && liveClips.length === 0 && photos.some(Boolean));
            if (slideshowAttempted) {
                try {
                    const audio = await audioPromise;
                    if (!audio) {
                        throw new Error('audio tidak ada');
                    }
                    const musicSeconds = result.slides.decoded?.musicd ?? photos.filter(Boolean).length * 3;
                    const bytes = await buildSlideshow(photos.filter(Boolean), audio, Math.max(1, musicSeconds / photos.filter(Boolean).length));
                    slideshowBytes = bytes;
                    await m.reply({
                        video: bytes,
                        caption: buildCaption(result.details, `${result.images.length} foto`),
                    });
                    videoSent = true;
                } catch {
                    // Reported below when photos were delivered.
                }
            }
            for (const clipUrl of liveClips) {
                try {
                    const clipBytes = await fetchBytes(clipUrl);
                    await m.reply({ video: clipBytes });
                    videoSent = true;
                } catch {
                    // Motion clips are an extra; the photos already landed.
                }
            }
            if (slideshowAttempted && !videoSent && sent > 0) {
                await m.reply('Video slideshow gagal dibuat, tapi fotonya sudah terkirim.');
            }
        }
        if (sent === 0 && !videoSent && !motionParentSent) {
            await m.reply('Gagal mengunduh: medianya tidak bisa diambil dari situs.');
            return;
        }
        if (motionFailed) {
            await m.reply('Foto photolive-nya sudah terkirim, tapi bagian motion-nya gagal terkirim.');
        }
        await sendAudio(m, result.links.audio, slideshowBytes, await audioPromise);
        return;
    }
    const videoUrl = result.links.hd ?? result.links.noWatermark;
    if (!videoUrl) {
        await m.reply('Tidak ada video yang bisa diunduh dari tautan ini.');
        return;
    }
    // Audio downloads alongside everything below instead of
    // waiting for the probe to finish first.
    const audioPromise = result.links.audio
        ? fetchBytes(result.links.audio).catch(() => null)
        : Promise.resolve(null);
    // The HD link is often HEVC with the moov atom at the end:
    // WhatsApp's player rejects some of those files outright and
    // cannot stream them. The no-watermark link is H.264 with a
    // front moov, so prefer it whenever the HD link is HEVC.
    // The head probe is quick; the tail probe that a moov-at-end
    // file needs can take seconds on a cold CDN range, so it
    // runs while the HD download is already in flight and only
    // aborts that download when the codec really is HEVC.
    let bytes;
    // Whichever rendition the probes prefer, a failed fetch of
    // that link falls back to the other rendition instead of
    // failing the whole command: the probes only rank the
    // links, they must not turn one dead link into no video.
    const fetchEither = async (preferred, fallback) => {
        try {
            const fetched = await fetchBytes(preferred);
            if (fetched.length > 0) {
                return fetched;
            }
            throw new Error('media kosong');
        } catch {
            return fetchBytes(fallback);
        }
    };
    if (result.links.hd && result.links.noWatermark) {
        const probe = await probeVideoHead(result.links.hd);
        // A halved-timing HD rendition is the downloader's own
        // heavy re-encode (measured on @buzzanaksma0: 70 MB at
        // a declared 25 Mbps for a 44 s clip, stuttering in
        // WhatsApp's player even after the timing repair),
        // while the no-watermark rendition of the same post is
        // the clean original encode at the same 1080x1920
        // (15.6 MB, correct duration; byte-identical to the
        // tikwm play rendition, whose hdplay is HEVC). Prefer
        // that clean rendition whenever it carries the same
        // resolution; a lower-resolution fallback keeps the
        // repaired HD instead, so quality never drops.
        const clean = probe.halved && !probe.hevc
            ? await probeVideoHead(result.links.noWatermark)
            : null;
        if (clean && !clean.hevc && !clean.halved
            && clean.width >= probe.width && clean.height >= probe.height
            && Math.min(clean.width, clean.height) >= 720) {
            bytes = await fetchEither(result.links.noWatermark, result.links.hd);
        } else if (probe.hevc) {
            bytes = await fetchEither(result.links.noWatermark, result.links.hd);
        } else if (probe.hevc === null) {
            const controller = new AbortController();
            // Single connection on purpose: ranged parallel
            // chunks each seek on this CDN and measured slower
            // than one sequential read.
            const download = fetchBytes(result.links.hd, {
                signal: controller.signal,
            });
            download.catch(() => {});
            const tail = await probeVideoTail(result.links.hd, probe.size);
            // The halved-timing check above only sees a front
            // moov; a moov-at-end HD rendition reaches this
            // branch with halved unknown, so the tail probe
            // applies the same clean-rendition preference.
            const tailClean = tail.info?.halved && !tail.hevc
                ? await probeVideoHead(result.links.noWatermark)
                : null;
            if (tail.hevc || (tailClean && !tailClean.hevc && !tailClean.halved
                && tailClean.width >= tail.info.width
                && tailClean.height >= tail.info.height
                && Math.min(tailClean.width, tailClean.height) >= 720)) {
                controller.abort();
                bytes = await fetchEither(result.links.noWatermark, result.links.hd);
            } else {
                try {
                    bytes = await download;
                } catch {
                    bytes = await fetchBytes(result.links.noWatermark);
                }
                if (isHevcVideo(bytes)) {
                    // Keep the HEVC bytes already in hand when
                    // the fallback link is dead; re-downloading
                    // the same HD file would only waste bandwidth.
                    bytes = await fetchBytes(result.links.noWatermark).catch(() => bytes);
                }
            }
        } else {
            bytes = await fetchEither(result.links.hd, result.links.noWatermark);
        }
    } else {
        bytes = await fetchBytes(videoUrl);
    }
    if (!bytes || bytes.length === 0) {
        await m.reply('Gagal mengunduh: videonya kosong dari situs.');
        return;
    }
    bytes = await fixBrokenAudioTrack(bytes);
    bytes = await fixHalvedHeaderDurations(bytes);
    bytes = await normalizeForPlayer(bytes);
    bytes = await ensureFaststart(bytes);
    await m.reply({ video: bytes, caption: buildVideoCaption(result.details) });
    await sendAudio(m, result.links.audio, bytes, await audioPromise);
}

export default {
    name: 'tiktok',
    aliases: ['tt', 'ttdl'],
    description: 'Unduh video atau slide TikTok tanpa watermark, plus versi audionya.',
    category: 'downloader',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, { text = '' } = {}) {
        const url = findUrl(text, TIKTOK_URL_PATTERN) ?? findUrl(m.quoted?.text ?? '', TIKTOK_URL_PATTERN);
        if (!url) {
            await m.reply('Kirim .tiktok <link TikTok>, atau reply pesan berisi link TikTok dengan .tiktok.');
            return;
        }
        await setProcessing(m, true);
        try {
            await runChecked(m, url);
        } catch (error) {
            await m.reply(`Gagal mengunduh: ${error?.message ?? 'terjadi kesalahan.'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
