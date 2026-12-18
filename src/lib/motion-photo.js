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
import { imageDimensions, resizeJpegMaxEdge } from './image.js';

const execFileAsync = promisify(execFile);
const MAX_CHILD_SECONDS = 60;
const IMAGE_SD_EDGE = 1600;
const IMAGE_HD_EDGE = 2560;

async function probeMedia(path) {
    const { stdout } = await execFileAsync('ffprobe', [
        '-v', 'error',
        '-show_entries', 'format=duration,format_name',
        '-show_entries', 'stream=codec_type,codec_name,width,height',
        '-of', 'json', path,
    ], { timeout: 30_000 });
    const info = JSON.parse(stdout);
    const duration = Number(info.format?.duration);
    if (!Number.isFinite(duration) || duration <= 0) {
        return null;
    }
    const streams = Array.isArray(info.streams) ? info.streams : [];
    const videoStream = streams.find((stream) => stream.codec_type === 'video');
    return {
        duration,
        format: String(info.format?.format_name ?? ''),
        videoCodec: videoStream?.codec_name ?? null,
        audioCodec: streams.find((stream) => stream.codec_type === 'audio')?.codec_name ?? null,
        width: Number(videoStream?.width) || undefined,
        height: Number(videoStream?.height) || undefined,
    };
}

/**
 * Build motion photo parts from a clip: middle frame plus child clip
 * at full source duration, stream-copied when already H.264 MP4.
 *
 * @param {Buffer} bytes - Source GIF or video bytes.
 * @returns {Promise<{frame:Buffer, child:Buffer, offsetMs:number}|null>} Parts, or null.
 */
export async function buildMotionParts(bytes) {
    const dir = await mkdtemp(join(tmpdir(), 'itsuki-motion-'));
    try {
        const inputPath = join(dir, 'in.bin');
        const framePath = join(dir, 'frame.jpg');
        const childPath = join(dir, 'child.mp4');
        await writeFile(inputPath, bytes);
        const media = await probeMedia(inputPath);
        if (media === null) {
            return null;
        }
        const { duration } = media;
        const childDuration = Math.min(duration, MAX_CHILD_SECONDS);
        const start = Math.max(0, (duration - childDuration) / 2);
        const frameAt = start + childDuration / 2;
        await execFileAsync('ffmpeg', [
            '-y', '-v', 'error', '-ss', String(frameAt), '-i', inputPath,
            '-frames:v', '1', '-q:v', '2', framePath,
        ], { timeout: 60_000 });
        const canCopy = duration <= MAX_CHILD_SECONDS
            && media.videoCodec === 'h264'
            && (media.audioCodec === null || media.audioCodec === 'aac')
            && media.format.includes('mp4');
        if (canCopy) {
            await execFileAsync('ffmpeg', [
                '-y', '-v', 'error', '-i', inputPath,
                '-map', '0:v:0', '-map', '0:a?',
                '-c', 'copy', '-movflags', '+faststart',
                childPath,
            ], { timeout: 60_000, maxBuffer: 10 * 1024 * 1024 });
        } else {
            await execFileAsync('ffmpeg', [
                '-y', '-v', 'error', '-ss', String(start), '-i', inputPath,
                '-t', String(childDuration),
                '-map', '0:v:0', '-map', '0:a?',
                '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
                '-c:v', 'libx264', '-preset', 'medium', '-crf', '18',
                '-profile:v', 'high', '-pix_fmt', 'yuv420p',
                '-c:a', 'aac', '-b:a', '128k',
                '-movflags', '+faststart',
                childPath,
            ], { timeout: 600_000, maxBuffer: 10 * 1024 * 1024 });
        }
        const [frame, child] = await Promise.all([readFile(framePath), readFile(childPath)]);
        if (frame.length === 0 || child.length === 0) {
            return null;
        }
        return {
            frame,
            child,
            offsetMs: 0,
            seconds: Math.round(childDuration),
            width: media.width,
            height: media.height,
        };
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

async function jpegAtMost(frame, maxEdge, quality) {
    try {
        return await resizeJpegMaxEdge(frame, maxEdge, quality);
    } catch (error) {
        // The raw frame is only a safe fallback when it already is
        // JPEG; PNG or WebP bytes under an image/jpeg label would
        // be mislabeled, so those failures stay failures.
        if (frame[0] === 0xff && frame[1] === 0xd8) {
            return frame;
        }
        throw error;
    }
}

/**
 * Send a motion photo: parent image pairedMediaType 5, optional HD
 * child when the frame exceeds 1600px, motion child pairedMediaType 6.
 * The parent and HD child are always re-encoded as JPEG, since the
 * frame may be a PNG or WebP photo. A motion child failure does not
 * throw: the parent already landed, so the caller reports a partial
 * delivery from `motionSent` instead of a total failure.
 *
 * @param {import('../core/context.js').MessageContext} m - Message context.
 * @param {{frame:Buffer, child:Buffer, offsetMs?:number, caption?:string}} parts - Motion parts.
 * @returns {Promise<{parent: object, motionSent: boolean}>} Parent message and whether the motion child landed.
 */
export async function sendMotionPhoto(m, { frame, child, offsetMs = 0, caption = undefined, seconds = undefined, width = undefined, height = undefined }) {
    const dimensions = await imageDimensions(frame).catch(() => null);
    const longest = dimensions ? Math.max(dimensions.width, dimensions.height) : 0;
    const pairHd = longest > IMAGE_SD_EDGE;
    const parentImage = await jpegAtMost(frame, IMAGE_SD_EDGE, 92);
    const parent = await m.reply({
        image: parentImage,
        mimetype: 'image/jpeg',
        caption,
        contextInfo: { pairedMediaType: 5 },
    });
    if (pairHd) {
        const hdImage = await jpegAtMost(frame, IMAGE_HD_EDGE, 95).catch(() => null);
        if (hdImage !== null) {
            await m.reply({
                image: hdImage,
                mimetype: 'image/jpeg',
                association: { type: 'HD', parent: parent.key },
                contextInfo: { pairedMediaType: 4 },
            }).catch(() => null);
        }
    }
    const thumbnail = await resizeJpegMaxEdge(frame, 72, 60).catch(() => null);
    let motionSent = true;
    try {
        await m.reply({
            video: child,
            mimetype: 'video/mp4',
            seconds,
            width: width ?? dimensions?.width,
            height: height ?? dimensions?.height,
            jpegThumbnail: thumbnail ? thumbnail.toString('base64') : undefined,
            association: { type: 'MOTION_PHOTO', parent: parent.key },
            contextInfo: { pairedMediaType: 6 },
            motionPhotoPresentationOffsetMs: offsetMs,
        });
    } catch {
        motionSent = false;
    }
    return { parent, motionSent };
}
