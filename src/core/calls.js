/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { BotError, reportError } from '../lib/errors.js';
import { identityFrom } from '../lib/guards.js';
import { isStaff, resolveLidToPn, resolvePnToLid } from '../lib/identity.js';
import { resolveMediaSource } from '../lib/call-media.js';

const DIRECT_ACTIVE_TIMEOUT_MS = 30_000;
const GROUP_ACTIVE_TIMEOUT_MS = 120_000;
const RECORDINGS_DIR = 'calls/recordings';
const VIDEO_WIDTH = 640;
const VIDEO_HEIGHT = 360;
const VIDEO_FPS = 15;
const RECORDING_STOP_TIMEOUT_MS = 5_000;
const CONVERT_TIMEOUT_MS = 120_000;
const MAX_RECORDING_SEND_BYTES = 16 * 1024 * 1024;
const MAX_RECORDINGS_KEPT = 20;

const execFileAsync = promisify(execFile);

function positiveNumber(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function asJid(value) {
    if (typeof value !== 'string' || value === '') {
        return '';
    }
    return value.includes('@') ? value : `${value}@s.whatsapp.net`;
}

function sanitizeFileStem(value) {
    return String(value ?? '').replace(/[^A-Za-z0-9._-]+/g, '_');
}

/**
 * Render an end-of-call reason for the owner notice. The engine
 * reports the reason as a nested object on some paths; stringifying
 * it directly would print "[object Object]".
 */
function formatEndReason(reason) {
    let current = reason;
    for (let i = 0; i < 3 && current !== null && typeof current === 'object'; i++) {
        const next = current.reason ?? current.message ?? current.code ?? current.endReason;
        if (next === undefined || next === null) {
            break;
        }
        current = next;
    }
    if (current === undefined || current === null) {
        return undefined;
    }
    if (current instanceof Error) {
        return current.message;
    }
    if (typeof current === 'object') {
        try {
            return JSON.stringify(current);
        } catch {
            return undefined;
        }
    }
    return String(current);
}

/**
 * @typedef {object} CallsSettings
 * @property {boolean} record - Record calls to `calls/recordings/`; defaults to false, toggled at runtime with `.voip record`.
 * @property {number} maxMediaMB - Cap for URL downloads; defaults to 100.
 * @property {string} defaultAudio - Bot-relative audio clip played when a call becomes active; empty means none.
 * @property {string} defaultVideo - Bot-relative video clip played when a video call becomes active; empty means none.
 */

/**
 * Resolve the calls settings with the documented defaults. Unknown
 * keys are ignored; a partial user block keeps the defaults for
 * the keys it omits.
 *
 * @param {object} [callsConfig] - The `calls` block from config.
 * @returns {CallsSettings} Effective settings.
 */
export function resolveCallsSettings(callsConfig = {}) {
    return {
        record: callsConfig?.record ?? false,
        maxMediaMB: positiveNumber(callsConfig?.maxMediaMB, 100),
        defaultAudio: typeof callsConfig?.defaultAudio === 'string' ? callsConfig.defaultAudio : '',
        defaultVideo: typeof callsConfig?.defaultVideo === 'string' ? callsConfig.defaultVideo : '',
    };
}

/**
 * @typedef {object} CallStatusInfo
 * @property {'incoming' | 'outgoing'} direction
 * @property {boolean} video
 * @property {boolean} isGroup
 * @property {string} targetLabel - JID, list, or link the call belongs to.
 * @property {number} startedAt - Epoch milliseconds when the call record was created.
 * @property {string | null} connection - Last engine connection state, when reported.
 * @property {boolean} recording - True while a recording is running.
 * @property {boolean} recordEnabled - True while recording is enabled for calls started from now on.
 * @property {string[]} peers - Participant JIDs, when known.
 */

/**
 * @typedef {object} CallsHandle
 * @property {CallsSettings} settings - Effective settings.
 * @property {(jid: string, options?: { video?: boolean, audio?: import('./call-media.js').ResolvedMedia | null, videoFile?: import('./call-media.js').ResolvedMedia | null }) => Promise<void>} startDirect - Place a 1:1 call.
 * @property {(targets: string | string[], options?: { video?: boolean, audio?: import('./call-media.js').ResolvedMedia | null, videoFile?: import('./call-media.js').ResolvedMedia | null }) => Promise<void>} startGroup - Ring a group or a list of people.
 * @property {(url: string, options?: { video?: boolean }) => Promise<void>} joinLink - Join a call link.
 * @property {(media: 'audio' | 'video') => Promise<string>} createLink - Create a reusable call link and return its URL.
 * @property {(source: import('./call-media.js').ResolvedMedia) => Promise<void>} playAudio - Play resolved audio into the active call.
 * @property {(source: import('./call-media.js').ResolvedMedia) => Promise<void>} playVideo - Play resolved video into the active call.
 * @property {() => Promise<boolean>} hangupActive - End the active call; false when there is none.
 * @property {(enabled: boolean) => boolean} setRecordEnabled - Set recording for calls started from now on; returns the new state.
 * @property {() => boolean} isRecordEnabled - True while recording is enabled for calls started from now on.
 * @property {() => Promise<RecordingEntry[]>} listRecordings - Saved recordings, newest first.
 * @property {() => CallStatusInfo | null} getStatus - Snapshot of the active call, or null.
 * @property {() => boolean} isActive - True while a call record exists.
 * @property {() => Promise<void>} close - End the active call and detach from the socket.
 */

/**
 * @typedef {object} RecordingEntry
 * @property {string} id - Recording stem, from the call id.
 * @property {string} [audioPath] - Playable `.ogg` preferred over raw `.s16le`.
 * @property {string} [videoPath] - Recorded `.mp4`, 1:1 video calls only.
 * @property {number} mtimeMs - Newest modification time of the entry's files.
 */

/**
 * @typedef {object} CallsOptions
 * @property {import('@whiskeysockets/baileys').WASocket} suki - The Baileys socket; the manager subscribes to its `call` events.
 * @property {import('./send.js').SendAdapter} send - The send funnel, used for the end-of-call owner notice.
 * @property {string[]} [ownerJids] - Resolved owner destinations for the recording notice.
 * @property {object} [staff] - Staff lists from config; only staff callers are accepted.
 * @property {import('pino').Logger} logger
 * @property {(context: { module: string, detail?: string }, error: unknown) => Promise<void> | void} [notifyError] - Owner notice for call setup failures; never throws.
 * @property {object} [settings] - The `calls` block from config.
 */

/**
 * Create the call manager wrapper. The `baileys-voip` package is
 * imported lazily so a missing install never stops the bot from
 * booting; the caller keeps the bot running with calls disabled
 * when this throws. The manager owns every call decision: no
 * other module answers or rejects calls. At most one call is
 * active; a second incoming call is rejected while one runs.
 * Listeners never throw: a failure inside one is logged and the
 * affected call is hung up, so a bad call cannot take the
 * process down with it.
 *
 * @param {CallsOptions} options - Socket, adapters, staff, and settings.
 * @returns {Promise<CallsHandle>} The calls handle.
 */
export async function createCalls(options) {
    const { suki, send, logger } = options;
    if (!suki) {
        throw new BotError('missing-socket', 'createCalls requires a socket');
    }
    if (!send) {
        throw new BotError('missing-adapter', 'createCalls requires a send adapter');
    }
    if (!logger) {
        throw new BotError('missing-logger', 'createCalls requires a logger');
    }
    const voip = await import('baileys-voip');
    const log = logger.child({ module: 'calls' });
    const staff = options.staff ?? {};
    const ownerJids = [...new Set(options.ownerJids ?? [])];
    const settings = resolveCallsSettings(options.settings);
    const notifyError = typeof options.notifyError === 'function'
        ? options.notifyError
        : async () => {};
    const lidMapping = suki.signalRepository?.lidMapping;

    const manager = voip.createCallManager(suki);
    const audioPlayer = voip.createAudioPlayer();
    const videoPlayer = voip.createVideoPlayer();
    let active = null;
    let videoSubscribed = false;
    let closed = false;
    let recordEnabled = settings.record;

    async function sendToOwners(text) {
        for (const jid of ownerJids) {
            try {
                await send.send(jid, { text });
            } catch (error) {
                log.error({ err: error, jid }, 'call notice failed');
            }
        }
    }

    async function callerKey(offer) {
        const fromKey = identityFrom(asJid(offer?.from));
        const callerKey = identityFrom(asJid(offer?.caller));
        const pn = identityFrom(asJid(offer?.callerPn)).pn ?? callerKey.pn ?? fromKey.pn;
        const lid = fromKey.lid ?? callerKey.lid;
        let resolvedPn = pn;
        if (resolvedPn === undefined && lid !== undefined && lidMapping) {
            resolvedPn = await resolveLidToPn(lid, { lidMapping }) ?? undefined;
        }
        return { pn: resolvedPn, lid };
    }

    async function resolveDialTarget(jid) {
        const lid = await resolvePnToLid(jid, { lidMapping });
        return lid ?? jid;
    }

    async function runCleanups(cleanups) {
        for (const cleanup of cleanups) {
            try {
                await cleanup();
            } catch (error) {
                log.warn({ err: error }, 'media cleanup failed');
            }
        }
        cleanups.length = 0;
    }

    async function stopRecording(recording) {
        if (!recording) {
            return {};
        }
        try {
            recording.audioSource?.unpipe?.(recording.audioStream);
        } catch {
        }
        try {
            recording.videoSource?.unpipe?.(recording.videoWriter);
        } catch {
        }
        const done = [];
        if (recording.audioStream) {
            done.push(new Promise((resolvePromise) => {
                const timer = setTimeout(resolvePromise, RECORDING_STOP_TIMEOUT_MS);
                recording.audioStream.once('finish', () => {
                    clearTimeout(timer);
                    resolvePromise();
                });
                recording.audioStream.once('error', () => {
                    clearTimeout(timer);
                    resolvePromise();
                });
                recording.audioStream.end();
            }));
        }
        if (recording.videoWriter) {
            try {
                recording.videoWriter.end();
            } catch {
            }
        }
        const videoDone = recording.videoWriter?.finished?.catch(() => {});
        if (videoDone) {
            done.push(Promise.race([
                videoDone,
                new Promise((resolvePromise) => setTimeout(resolvePromise, RECORDING_STOP_TIMEOUT_MS)),
            ]));
        }
        await Promise.all(done);
        return {
            ...(recording.audioFailed ? {} : { audioPath: recording.audioPath }),
            ...(recording.videoFailed || !recording.videoPath ? {} : { videoPath: recording.videoPath }),
        };
    }

    async function convertRecordingToOgg(rawPath) {
        if (!rawPath.endsWith('.s16le')) {
            return null;
        }
        const oggPath = rawPath.slice(0, -'.s16le'.length) + '.ogg';
        try {
            await execFileAsync('ffmpeg', [
                '-y', '-hide_banner', '-loglevel', 'error',
                '-f', 's16le', '-ar', '16000', '-ac', '1', '-i', rawPath,
                '-c:a', 'libopus', '-b:a', '48k', oggPath,
            ], { timeout: CONVERT_TIMEOUT_MS });
            const info = await stat(oggPath);
            if (!info.isFile()) {
                return null;
            }
            try {
                await unlink(rawPath);
            } catch {
            }
            return oggPath;
        } catch (error) {
            reportError(log, 'call recording conversion failed', { module: 'calls' }, error);
            return null;
        }
    }

    async function sendRecordingAudio(audioPath) {
        let data;
        try {
            const info = await stat(audioPath);
            if (!info.isFile() || info.size > MAX_RECORDING_SEND_BYTES) {
                return;
            }
            data = await readFile(audioPath);
        } catch (error) {
            reportError(log, 'call recording read failed', { module: 'calls' }, error);
            return;
        }
        for (const jid of ownerJids) {
            try {
                await send.send(jid, { audio: data, mimetype: 'audio/ogg; codecs=opus', ptt: true });
            } catch (error) {
                log.error({ err: error, jid }, 'call recording notice failed');
            }
        }
    }

    async function startRecording(call, meta) {
        if (!recordEnabled) {
            return null;
        }
        try {
            await mkdir(join(resolve(), RECORDINGS_DIR), { recursive: true });
            const base = join(resolve(), RECORDINGS_DIR, sanitizeFileStem(call.id));
            const audioPath = `${base}.s16le`;
            const audioStream = createWriteStream(audioPath);
            const recording = {
                audioPath,
                audioStream,
                audioSource: null,
                audioFailed: false,
                videoPath: null,
                videoWriter: null,
                videoSource: null,
                videoFailed: false,
            };
            audioStream.on('error', () => {
                recording.audioFailed = true;
            });
            recording.audioSource = call.receiver.subscribe();
            recording.audioSource.pipe(audioStream);
            if (meta.video && !meta.isGroup) {
                const videoPath = `${base}.mp4`;
                const writer = voip.createVideoFileWriter(videoPath, { fps: VIDEO_FPS });
                recording.videoPath = videoPath;
                recording.videoWriter = writer;
                writer.on('error', () => {
                    recording.videoFailed = true;
                });
                recording.videoSource = call.receiver.video();
                recording.videoSource.pipe(writer);
            }
            return recording;
        } catch (error) {
            reportError(log, 'call recording failed to start', { module: 'calls' }, error);
            return null;
        }
    }

    async function pruneRecordings(keepPaths) {
        try {
            const dir = join(resolve(), RECORDINGS_DIR);
            const names = await readdir(dir);
            const byStem = new Map();
            for (const name of names) {
                const ext = extname(name).toLowerCase();
                if (ext !== '.ogg' && ext !== '.s16le' && ext !== '.mp4') {
                    continue;
                }
                const full = join(dir, name);
                const stem = basename(name, ext);
                const entry = byStem.get(stem) ?? { paths: [], mtimeMs: 0 };
                entry.paths.push(full);
                try {
                    entry.mtimeMs = Math.max(entry.mtimeMs, (await stat(full)).mtimeMs);
                } catch {
                }
                byStem.set(stem, entry);
            }
            const sorted = [...byStem.values()].sort((a, b) => b.mtimeMs - a.mtimeMs);
            for (const entry of sorted.slice(MAX_RECORDINGS_KEPT)) {
                for (const path of entry.paths) {
                    if (keepPaths.has(path)) {
                        continue;
                    }
                    try {
                        await unlink(path);
                    } catch {
                    }
                }
            }
        } catch (error) {
            reportError(log, 'call recordings prune failed', { module: 'calls' }, error);
        }
    }

    async function onCallEnded(call, info) {
        if (active?.call !== call) {
            return;
        }
        const record = active;
        active = null;
        await Promise.race([
            record.setupDone ?? Promise.resolve(),
            new Promise((resolvePromise) => setTimeout(resolvePromise, RECORDING_STOP_TIMEOUT_MS)),
        ]);
        if (videoSubscribed) {
            videoSubscribed = false;
            try {
                record.videoSub?.unsubscribe();
            } catch {
            }
        }
        try {
            record.audioSub?.unsubscribe();
        } catch {
        }
        try {
            audioPlayer.stop();
        } catch {
        }
        try {
            videoPlayer.stop();
        } catch {
        }
        await runCleanups(record.cleanups);
        const files = await stopRecording(record.recording);
        if (files.audioPath !== undefined) {
            files.audioPath = (await convertRecordingToOgg(files.audioPath)) ?? files.audioPath;
        }
        const seconds = Math.max(0, Math.round((Date.now() - record.startedAt) / 1000));
        const minutes = Math.floor(seconds / 60);
        const rest = seconds % 60;
        const rawEndReason = info?.endReason ?? call.state?.endReason;
        const endReason = formatEndReason(rawEndReason);
        if (files.audioPath !== undefined || files.videoPath !== undefined) {
            const lines = [
                'Panggilan berakhir.',
                `Target: ${record.targetLabel}`,
                `Durasi: ${minutes}:${String(rest).padStart(2, '0')}`,
            ];
            if (endReason !== undefined) {
                lines.push(`Alasan: ${String(endReason)}`);
            }
            lines.push(`Rekaman audio: ${files.audioPath ?? '-'}`);
            if (files.videoPath !== undefined) {
                lines.push(`Rekaman video: ${files.videoPath}`);
            }
            await sendToOwners(lines.join('\n'));
            if (files.audioPath !== undefined && files.audioPath.endsWith('.ogg')) {
                await sendRecordingAudio(files.audioPath);
            }
        }
        log.info({ call: call.id, seconds, endReason: rawEndReason }, 'call ended');
        if (files.audioPath !== undefined || files.videoPath !== undefined) {
            const keep = new Set([files.audioPath, files.videoPath].filter(Boolean));
            if (active?.recording) {
                keep.add(active.recording.audioPath);
                if (active.recording.videoPath) {
                    keep.add(active.recording.videoPath);
                }
            }
            await pruneRecordings(keep);
        }
    }

    function attachCall(call) {
        call.on('stateChange', (from, to) => {
            const next = typeof to?.status === 'string' ? to.status.toLowerCase() : null;
            if (active !== null && active.call === call && next !== null) {
                active.status = next;
            }
            log.info({ call: call.id, from: from?.status, to: to?.status }, 'call state changed');
        });
        call.on('participantJoin', (participant) => {
            log.info({ call: call.id, participant: participant?.jid }, 'participant joined');
        });
        call.on('participantLeave', (participant) => {
            log.info({ call: call.id, participant: participant?.jid }, 'participant left');
        });
        call.on('handRaised', (jid, raised) => {
            log.info({ call: call.id, jid, raised }, 'hand raised');
        });
        call.on('reaction', (reaction) => {
            log.info({ call: call.id, reaction }, 'call reaction');
        });
        call.on('videoUpgradeRequest', () => {
            call.acceptVideo().catch((error) => {
                reportError(log, 'video upgrade failed', { module: 'calls' }, error);
            });
        });
        call.once(voip.CallStatus.Ended, (info) => {
            onCallEnded(call, info).catch((error) => {
                reportError(log, 'end-of-call handling failed', { module: 'calls' }, error);
            });
        });
    }

    function isPreConnection(status) {
        return status === 'offering' || status === 'ringing' || status === 'waiting';
    }

    async function playAudioInternal(record, source) {
        await runCleanups(record.cleanups);
        if (active !== record) {
            await runCleanups([source.cleanup]);
            throw new BotError('no-active-call', 'tidak ada panggilan aktif');
        }
        let resource;
        try {
            resource = source.raw
                ? voip.createAudioResource(source.input, { inputType: voip.StreamType.Raw })
                : voip.createAudioResource(source.input);
        } catch (error) {
            await runCleanups([source.cleanup]);
            throw new BotError('audio-play', 'audio tidak bisa diputar', { cause: error });
        }
        audioPlayer.play(resource);
        record.cleanups.push(source.cleanup);
    }

    async function playVideoInternal(record, source) {
        await runCleanups(record.cleanups);
        if (active !== record) {
            await runCleanups([source.cleanup]);
            throw new BotError('no-active-call', 'tidak ada panggilan aktif');
        }
        let resource;
        try {
            resource = voip.createVideoResource(source.input, {
                width: VIDEO_WIDTH,
                height: VIDEO_HEIGHT,
                fps: VIDEO_FPS,
            });
        } catch (error) {
            await runCleanups([source.cleanup]);
            throw new BotError('video-play', 'video tidak bisa diputar', { cause: error });
        }
        if (!videoSubscribed) {
            try {
                record.videoSub = record.call.subscribe(videoPlayer);
                videoSubscribed = true;
            } catch (error) {
                await runCleanups([source.cleanup]);
                throw new BotError('video-play', 'video tidak bisa diputar', { cause: error });
            }
        }
        videoPlayer.play(resource);
        record.cleanups.push(source.cleanup);
        if (!record.call.videoEnabled) {
            try {
                await record.call.startVideo({ fps: VIDEO_FPS });
            } catch (error) {
                throw new BotError('video-start', 'video tidak bisa dimulai', { cause: error });
            }
        }
        if (typeof source.input === 'string' && !source.raw) {
            try {
                const audioResource = voip.createAudioResource(source.input);
                audioPlayer.play(audioResource);
            } catch (error) {
                reportError(log, 'video audio failed', { module: 'calls' }, error);
            }
        }
    }

    async function resolveDefault(kind, value) {
        try {
            return await resolveMediaSource(
                { kind: 'file', value },
                kind,
                { maxBytes: settings.maxMediaMB * 1024 * 1024 },
            );
        } catch (error) {
            reportError(log, 'default media failed', { module: 'calls' }, error);
            return null;
        }
    }

    async function playDefaultMedia(record, meta) {
        if (active !== record) {
            return;
        }
        const audioSource = meta.initialAudio
            ?? (settings.defaultAudio !== '' ? await resolveDefault('audio', settings.defaultAudio) : null);
        if (audioSource !== null && active === record) {
            try {
                await playAudioInternal(record, audioSource);
            } catch (error) {
                reportError(log, 'initial audio failed', { module: 'calls' }, error);
            }
        }
        if (!meta.video || active !== record) {
            return;
        }
        const videoSource = meta.initialVideo
            ?? (settings.defaultVideo !== '' ? await resolveDefault('video', settings.defaultVideo) : null);
        if (videoSource !== null && active === record) {
            try {
                await playVideoInternal(record, videoSource);
            } catch (error) {
                reportError(log, 'initial video failed', { module: 'calls' }, error);
            }
        }
    }

    async function beginCall(create, meta) {
        const owned = [meta.initialAudio, meta.initialVideo].filter((source) => source !== null);
        const ownedCleanups = owned.map((source) => source.cleanup);
        let resolveSetup = () => {};
        if (closed) {
            await runCleanups(ownedCleanups);
            throw new BotError('calls-closed', 'panggilan sudah ditutup');
        }
        if (active !== null) {
            await runCleanups(ownedCleanups);
            throw new BotError('call-busy', 'bot sedang dalam panggilan');
        }
        let call;
        try {
            call = await create();
        } catch (error) {
            await runCleanups(ownedCleanups);
            reportError(log, 'call place failed', { module: 'calls' }, error);
            if (error instanceof BotError) {
                throw error;
            }
            throw new BotError('call-place', 'panggilan tidak bisa dimulai', { cause: error });
        }
        if (active !== null) {
            try {
                await call.hangup();
            } catch {
            }
            await runCleanups(ownedCleanups);
            throw new BotError('call-busy', 'bot sedang dalam panggilan');
        }
        active = {
            call,
            direction: meta.direction,
            video: meta.video,
            isGroup: meta.isGroup,
            targetLabel: meta.targetLabel,
            startedAt: Date.now(),
            status: null,
            recording: null,
            cleanups: [],
            audioSub: null,
            videoSub: null,
            setupDone: new Promise((resolvePromise) => {
                resolveSetup = resolvePromise;
            }),
        };
        const record = active;
        attachCall(call);
        const timeout = meta.isGroup ? GROUP_ACTIVE_TIMEOUT_MS : DIRECT_ACTIVE_TIMEOUT_MS;
        try {
            await voip.entersState(call, voip.CallStatus.Active, timeout);
        } catch (error) {
            try {
                await call.hangup();
            } catch {
            }
            await runCleanups(ownedCleanups);
            if (active === record) {
                active = null;
            }
            resolveSetup();
            reportError(log, 'call setup failed', { module: 'calls' }, error);
            await notifyError({ module: 'calls', detail: 'setup' }, error);
            throw new BotError('call-setup', 'panggilan tidak tersambung', { cause: error });
        }
        try {
            record.audioSub = call.subscribe(audioPlayer);
            record.recording = await startRecording(call, meta);
            await playDefaultMedia(record, meta);
        } finally {
            resolveSetup();
        }
    }

    async function onIncoming(offer) {
        try {
            if (active !== null) {
                await offer.reject().catch(() => {});
                log.info({ call: offer.id }, 'incoming call rejected: busy');
                return;
            }
            const key = await callerKey(offer);
            if (!isStaff(key, staff)) {
                await offer.reject().catch(() => {});
                log.info({ call: offer.id }, 'incoming call rejected: not staff');
                return;
            }
            const video = offer.isVideo === true;
            let call;
            try {
                call = await offer.accept(video ? { video: true } : {});
            } catch (error) {
                reportError(log, 'incoming call accept failed', { module: 'calls' }, error);
                await notifyError({ module: 'calls', detail: 'accept' }, error);
                return;
            }
            await beginCall(async () => call, {
                direction: 'incoming',
                video,
                isGroup: offer.isGroup === true,
                targetLabel: offer.groupJid ?? offer.callerPn ?? offer.from ?? offer.id,
                initialAudio: null,
                initialVideo: null,
            });
        } catch (error) {
            reportError(log, 'incoming call handling failed', { module: 'calls' }, error);
            await notifyError({ module: 'calls', detail: 'incoming' }, error);
        }
    }

    function onGroupCallNotice(notice) {
        log.info({ call: notice?.callId, from: notice?.from }, 'group call started');
    }

    function onMissed(callId, reason) {
        log.info({ call: callId, reason }, 'missed call');
    }

    function onManagerError(error) {
        reportError(log, 'call manager error', { module: 'calls' }, error);
        void notifyError({ module: 'calls' }, error);
    }

    manager.on('incoming', onIncoming);
    manager.on('groupCallNotice', onGroupCallNotice);
    manager.on('missed', onMissed);
    manager.on('error', onManagerError);

    return {
        settings,

        async startDirect(jid, options = {}) {
            const target = await resolveDialTarget(jid);
            await beginCall(
                () => manager.place(target, options.video ? { video: true, fps: VIDEO_FPS } : {}),
                {
                    direction: 'outgoing',
                    video: options.video === true,
                    isGroup: false,
                    targetLabel: jid,
                    initialAudio: options.audio ?? null,
                    initialVideo: options.videoFile ?? null,
                },
            );
        },

        async startGroup(targets, options = {}) {
            const dialTargets = Array.isArray(targets)
                ? await Promise.all(targets.map((target) => resolveDialTarget(target)))
                : await resolveDialTarget(targets);
            await beginCall(
                () => manager.placeGroupCall(dialTargets, options.video ? { video: true, fps: VIDEO_FPS } : {}),
                {
                    direction: 'outgoing',
                    video: options.video === true,
                    isGroup: true,
                    targetLabel: Array.isArray(targets) ? targets.join(',') : targets,
                    initialAudio: options.audio ?? null,
                    initialVideo: options.videoFile ?? null,
                },
            );
        },

        async joinLink(url, options = {}) {
            await beginCall(
                () => manager.joinCallLink(url, options.video ? { video: true } : {}),
                {
                    direction: 'outgoing',
                    video: options.video === true,
                    isGroup: true,
                    targetLabel: url,
                    initialAudio: null,
                    initialVideo: null,
                },
            );
        },

        async createLink(media) {
            const link = await manager.createCallLink(media === 'video' ? 'video' : 'audio');
            const url = link?.url;
            if (typeof url !== 'string' || url === '') {
                throw new BotError('call-link', 'call link tidak bisa dibuat');
            }
            return url;
        },

        async playAudio(source) {
            const record = active;
            if (record === null) {
                await runCleanups([source.cleanup]);
                throw new BotError('no-active-call', 'tidak ada panggilan aktif');
            }
            if (isPreConnection(record.status)) {
                await runCleanups([source.cleanup]);
                throw new BotError('call-not-connected', 'panggilan belum tersambung');
            }
            try {
                await playAudioInternal(record, source);
            } catch (error) {
                if (error instanceof BotError) {
                    throw error;
                }
                throw new BotError('audio-play', 'audio tidak bisa diputar', { cause: error });
            }
        },

        async playVideo(source) {
            const record = active;
            if (record === null) {
                await runCleanups([source.cleanup]);
                throw new BotError('no-active-call', 'tidak ada panggilan aktif');
            }
            if (isPreConnection(record.status)) {
                await runCleanups([source.cleanup]);
                throw new BotError('call-not-connected', 'panggilan belum tersambung');
            }
            try {
                await playVideoInternal(record, source);
            } catch (error) {
                if (error instanceof BotError) {
                    throw error;
                }
                throw new BotError('video-play', 'video tidak bisa diputar', { cause: error });
            }
        },

        async hangupActive() {
            if (active === null) {
                return false;
            }
            try {
                await active.call.hangup();
            } catch (error) {
                reportError(log, 'hangup failed', { module: 'calls' }, error);
            }
            return true;
        },

        setRecordEnabled(enabled) {
            recordEnabled = enabled === true;
            return recordEnabled;
        },

        isRecordEnabled() {
            return recordEnabled;
        },

        async listRecordings() {
            let names;
            try {
                names = await readdir(join(resolve(), RECORDINGS_DIR));
            } catch {
                return [];
            }
            const byStem = new Map();
            for (const name of names) {
                const ext = extname(name).toLowerCase();
                if (ext !== '.ogg' && ext !== '.s16le' && ext !== '.mp4') {
                    continue;
                }
                const id = basename(name, ext);
                const entry = byStem.get(id) ?? { id, audioPath: undefined, videoPath: undefined, mtimeMs: 0 };
                const full = join(resolve(), RECORDINGS_DIR, name);
                if (ext === '.mp4') {
                    entry.videoPath = full;
                } else if (entry.audioPath === undefined || ext === '.ogg') {
                    entry.audioPath = full;
                }
                try {
                    const info = await stat(full);
                    entry.mtimeMs = Math.max(entry.mtimeMs, info.mtimeMs);
                } catch {
                }
                byStem.set(id, entry);
            }
            return [...byStem.values()].sort((a, b) => b.mtimeMs - a.mtimeMs);
        },

        getStatus() {
            if (active === null) {
                return null;
            }
            const participants = (active.call.participants ?? [])
                .map((participant) => (typeof participant === 'string' ? participant : participant?.jid))
                .filter((jid) => typeof jid === 'string' && jid !== '');
            return {
                direction: active.direction,
                video: active.video,
                isGroup: active.isGroup,
                targetLabel: active.targetLabel,
                startedAt: active.startedAt,
                connection: active.status ?? null,
                recording: active.recording !== null,
                recordEnabled,
                peers: participants.length > 0 ? participants : [active.targetLabel],
            };
        },

        isActive() {
            return active !== null;
        },

        async close() {
            if (closed) {
                return;
            }
            closed = true;
            manager.off('incoming', onIncoming);
            manager.off('groupCallNotice', onGroupCallNotice);
            manager.off('missed', onMissed);
            manager.off('error', onManagerError);
            if (active !== null) {
                try {
                    await active.call.hangup();
                } catch (error) {
                    reportError(log, 'hangup on close failed', { module: 'calls' }, error);
                }
            }
            try {
                audioPlayer.stop();
            } catch {
            }
            try {
                videoPlayer.stop();
            } catch {
            }
        },
    };
}
