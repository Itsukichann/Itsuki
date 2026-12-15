/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { BotError } from './errors.js';

// Real-ESRGAN general-x4v3 (BSD-3-Clause, Xintao Wang) running on
// ONNX Runtime Web (MIT, Microsoft). Both are fetched once into
// session/hd and verified by hash, so the bot carries no native
// dependency and the feature works on any host that runs Node.
const ASSETS = [
    {
        name: 'model.onnx',
        url: 'https://huggingface.co/vlad-grig/realesr-general-x4v3-onnx/resolve/main/onnx/model.onnx',
        sha256: '7b10e80021ec3e0ff35017ae5022791879d93a799b2e201e1010a37510202266',
    },
    {
        name: 'ort.wasm.min.mjs',
        url: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.min.mjs',
        sha256: 'c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234',
    },
    {
        name: 'ort-wasm-simd-threaded.mjs',
        url: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.mjs',
        sha256: '30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3',
    },
    {
        name: 'ort-wasm-simd-threaded.wasm',
        url: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm',
        sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
    },
];
const MAX_INPUT_SIDE = 1024;
const SCALE = 4;
const DOWNLOAD_TIMEOUT_MS = 180_000;
const FFMPEG_TIMEOUT_MS = 120_000;
const FFMPEG_MAX_BUFFER = 10 * 1024 * 1024;
const INFERENCE_TIMEOUT_MS = 600_000;
const WORKER_IDLE_MS = 5 * 60_000;

const cacheDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'session', 'hd');

let assetsPromise = null;
let workerPromise = null;
let workerIdleTimer = null;
let busy = false;

function sha256(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

async function ensureAsset(asset) {
    const path = join(cacheDir, asset.name);
    try {
        const existing = await readFile(path);
        if (sha256(existing) === asset.sha256) {
            return;
        }
    } catch {
        // Missing or unreadable; download below.
    }
    const response = await fetch(asset.url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!response.ok) {
        throw new Error(`download ${asset.name} failed: HTTP ${response.status}`);
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (sha256(bytes) !== asset.sha256) {
        throw new Error(`download ${asset.name} failed hash verification`);
    }
    const tempPath = `${path}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(tempPath, bytes);
    await rename(tempPath, path);
}

function ensureAssets() {
    if (assetsPromise === null) {
        assetsPromise = (async () => {
            await mkdir(cacheDir, { recursive: true });
            for (const asset of ASSETS) {
                await ensureAsset(asset);
            }
        })().catch((error) => {
            assetsPromise = null;
            throw error;
        });
    }
    return assetsPromise;
}

function stopWorker() {
    if (workerIdleTimer !== null) {
        clearTimeout(workerIdleTimer);
        workerIdleTimer = null;
    }
    const promise = workerPromise;
    workerPromise = null;
    if (promise !== null) {
        promise.then((worker) => worker.terminate()).catch(() => {});
    }
}

function loadWorker() {
    if (workerPromise === null) {
        workerPromise = (async () => {
            await ensureAssets();
            const worker = new Worker(new URL('./hd-worker.js', import.meta.url), {
                workerData: { cacheDir },
            });
            await new Promise((resolve, reject) => {
                worker.once('message', (message) => {
                    if (message.type === 'ready') {
                        resolve();
                    } else {
                        reject(new Error('HD worker failed to start'));
                    }
                });
                worker.once('error', reject);
                worker.once('exit', (code) => {
                    reject(new Error(`HD worker exited with code ${code}`));
                });
            });
            worker.on('exit', () => {
                if (workerPromise !== null) {
                    workerPromise = null;
                }
            });
            return worker;
        })().catch((error) => {
            workerPromise = null;
            throw error;
        });
    }
    return workerPromise;
}

async function runInference(tensorData, width, height) {
    const worker = await loadWorker();
    if (workerIdleTimer !== null) {
        clearTimeout(workerIdleTimer);
        workerIdleTimer = null;
    }
    try {
        return await new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                cleanup();
                stopWorker();
                reject(new Error('HD inference timed out'));
            }, INFERENCE_TIMEOUT_MS);
            const onMessage = (message) => {
                cleanup();
                if (message.type === 'result') {
                    resolve(message);
                } else {
                    reject(new Error(message.message ?? 'HD inference failed'));
                }
            };
            const onError = (error) => {
                cleanup();
                reject(error);
            };
            const onExit = (code) => {
                cleanup();
                reject(new Error(`HD worker exited with code ${code}`));
            };
            const cleanup = () => {
                clearTimeout(timer);
                worker.off('message', onMessage);
                worker.off('error', onError);
                worker.off('exit', onExit);
            };
            worker.on('message', onMessage);
            worker.on('error', onError);
            worker.on('exit', onExit);
            worker.postMessage({ data: tensorData, width, height }, [tensorData.buffer]);
        });
    } finally {
        workerIdleTimer = setTimeout(stopWorker, WORKER_IDLE_MS);
        workerIdleTimer.unref();
    }
}

function runTool(tool, args) {
    return new Promise((resolve, reject) => {
        execFile(tool, args, { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: FFMPEG_MAX_BUFFER }, (error, stdout) => {
            if (error) {
                reject(error);
            } else {
                resolve(stdout);
            }
        });
    });
}

/**
 * Image dimensions per ffprobe.
 *
 * @param {string} path - Input file path.
 * @returns {Promise<{width: number, height: number}>}
 */
async function probeDimensions(path) {
    const stdout = await runTool('ffprobe', [
        '-v', 'error',
        '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height',
        '-of', 'json',
        path,
    ]);
    const stream = JSON.parse(stdout).streams?.[0];
    if (!stream?.width || !stream?.height) {
        throw new Error('ffprobe found no image stream');
    }
    return { width: stream.width, height: stream.height };
}

function cappedSize(width, height) {
    const longest = Math.max(width, height);
    if (longest <= MAX_INPUT_SIDE) {
        return { width, height };
    }
    const ratio = MAX_INPUT_SIDE / longest;
    return {
        width: Math.max(1, Math.round(width * ratio)),
        height: Math.max(1, Math.round(height * ratio)),
    };
}

async function decodeRgba(inputPath, width, height, rawPath) {
    await runTool('ffmpeg', [
        '-i', inputPath,
        '-vf', `scale=${width}:${height}:flags=lanczos`,
        '-frames:v', '1',
        '-f', 'rawvideo',
        '-pix_fmt', 'rgba',
        '-y', rawPath,
    ]);
    const raw = await readFile(rawPath);
    if (raw.length !== width * height * 4) {
        throw new Error(`decoded ${raw.length} bytes, expected ${width * height * 4}`);
    }
    return raw;
}

async function encodeRaw(rawPath, width, height, pixFmt, hasAlpha, outputPath) {
    const args = [
        '-f', 'rawvideo',
        '-pix_fmt', pixFmt,
        '-s', `${width}x${height}`,
        '-i', rawPath,
        '-frames:v', '1',
    ];
    if (hasAlpha) {
        args.push('-c:v', 'png', '-f', 'image2', '-y', outputPath);
    } else {
        args.push('-c:v', 'mjpeg', '-q:v', '2', '-f', 'image2', '-y', outputPath);
    }
    await runTool('ffmpeg', args);
    return readFile(outputPath);
}

async function scaleAlpha(rawPath, width, height, outWidth, outHeight, alphaPath) {
    await runTool('ffmpeg', [
        '-f', 'rawvideo',
        '-pix_fmt', 'rgba',
        '-s', `${width}x${height}`,
        '-i', rawPath,
        '-vf', `alphaextract,scale=${outWidth}:${outHeight}:flags=lanczos`,
        '-frames:v', '1',
        '-f', 'rawvideo',
        '-pix_fmt', 'gray',
        '-y', alphaPath,
    ]);
    return readFile(alphaPath);
}

async function upscaleWithAi(input, work) {
    const inputPath = `${work}.in`;
    const rawPath = `${work}.rgba`;
    const outRawPath = `${work}.out.raw`;
    const alphaPath = `${work}.alpha`;
    const outputPath = `${work}.out`;
    await writeFile(inputPath, input);
    const original = await probeDimensions(inputPath);
    const { width, height } = cappedSize(original.width, original.height);
    const raw = await decodeRgba(inputPath, width, height, rawPath);
    let hasAlpha = false;
    for (let i = 3; i < raw.length; i += 4) {
        if (raw[i] !== 255) {
            hasAlpha = true;
            break;
        }
    }
    const pixels = width * height;
    const tensorData = new Float32Array(3 * pixels);
    for (let i = 0; i < pixels; i++) {
        tensorData[i] = raw[i * 4] / 255;
        tensorData[pixels + i] = raw[i * 4 + 1] / 255;
        tensorData[2 * pixels + i] = raw[i * 4 + 2] / 255;
    }
    const output = await runInference(tensorData, width, height);
    const outHeight = output.dims[2];
    const outWidth = output.dims[3];
    const outPixels = outWidth * outHeight;
    const clamp = (value) => Math.max(0, Math.min(255, Math.round(value * 255)));
    let outRaw;
    if (hasAlpha) {
        const alpha = await scaleAlpha(rawPath, width, height, outWidth, outHeight, alphaPath);
        outRaw = Buffer.alloc(outPixels * 4);
        for (let i = 0; i < outPixels; i++) {
            outRaw[i * 4] = clamp(output.data[i]);
            outRaw[i * 4 + 1] = clamp(output.data[outPixels + i]);
            outRaw[i * 4 + 2] = clamp(output.data[2 * outPixels + i]);
            outRaw[i * 4 + 3] = alpha[i];
        }
    } else {
        outRaw = Buffer.alloc(outPixels * 3);
        for (let i = 0; i < outPixels; i++) {
            outRaw[i * 3] = clamp(output.data[i]);
            outRaw[i * 3 + 1] = clamp(output.data[outPixels + i]);
            outRaw[i * 3 + 2] = clamp(output.data[2 * outPixels + i]);
        }
    }
    await writeFile(outRawPath, outRaw);
    const image = await encodeRaw(
        outRawPath, outWidth, outHeight, hasAlpha ? 'rgba' : 'rgb24', hasAlpha, outputPath,
    );
    return {
        image,
        mimetype: hasAlpha ? 'image/png' : 'image/jpeg',
        width: outWidth,
        height: outHeight,
        ai: true,
    };
}

async function upscaleWithFfmpeg(input, work) {
    const inputPath = `${work}.in`;
    const outputPath = `${work}.out`;
    await writeFile(inputPath, input);
    const original = await probeDimensions(inputPath);
    const capped = cappedSize(original.width, original.height);
    const outWidth = capped.width * SCALE;
    const outHeight = capped.height * SCALE;
    const rawPath = `${work}.rgba`;
    const raw = await decodeRgba(inputPath, capped.width, capped.height, rawPath);
    let hasAlpha = false;
    for (let i = 3; i < raw.length; i += 4) {
        if (raw[i] !== 255) {
            hasAlpha = true;
            break;
        }
    }
    const args = [
        '-i', inputPath,
        '-vf', `scale=${outWidth}:${outHeight}:flags=lanczos,unsharp=5:5:0.8:5:5:0.0`,
        '-frames:v', '1',
    ];
    if (hasAlpha) {
        args.push('-c:v', 'png', '-f', 'image2', '-y', outputPath);
    } else {
        args.push('-c:v', 'mjpeg', '-q:v', '2', '-f', 'image2', '-y', outputPath);
    }
    await runTool('ffmpeg', args);
    return {
        image: await readFile(outputPath),
        mimetype: hasAlpha ? 'image/png' : 'image/jpeg',
        width: outWidth,
        height: outHeight,
        ai: false,
    };
}

/**
 * Upscale an image 4x with Real-ESRGAN, falling back to ffmpeg
 * lanczos when the AI path fails. One upscale runs at a time;
 * a concurrent call throws BotError code 'hd-busy'. Input longer
 * than 1024 px on its longest side is reduced to that cap first.
 *
 * @param {Buffer} input - Image bytes (PNG, JPEG, WebP, ...).
 * @returns {Promise<{image: Buffer, mimetype: string, width: number, height: number, ai: boolean}>}
 */
export async function upscaleImage(input) {
    if (busy) {
        throw new BotError('hd-busy', 'another HD upscale is already running');
    }
    busy = true;
    const work = join(tmpdir(), `itsuki-hd-${randomBytes(8).toString('hex')}`);
    try {
        try {
            return await upscaleWithAi(input, work);
        } catch {
            return await upscaleWithFfmpeg(input, work);
        }
    } finally {
        busy = false;
        for (const suffix of ['.in', '.rgba', '.out.raw', '.alpha', '.out']) {
            await unlink(`${work}${suffix}`).catch(() => {});
        }
    }
}
