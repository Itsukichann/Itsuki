/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';

// Inference runs here, off the bot's main thread: the WASM compute
// would otherwise block the event loop long enough for the
// WhatsApp connection to drop.
const cacheDir = workerData.cacheDir;
const ort = await import(pathToFileURL(join(cacheDir, 'ort.wasm.min.mjs')).href);
ort.env.wasm.wasmPaths = `${cacheDir}/`;
ort.env.wasm.numThreads = 2;
const model = await readFile(join(cacheDir, 'model.onnx'));
const session = await ort.InferenceSession.create(model, {
    executionProviders: ['wasm'],
});
parentPort.postMessage({ type: 'ready' });
parentPort.on('message', async (message) => {
    try {
        const tensor = new ort.Tensor('float32', message.data, [1, 3, message.height, message.width]);
        const results = await session.run({ input: tensor });
        parentPort.postMessage({
            type: 'result',
            dims: results.output.dims,
            data: results.output.data,
        });
    } catch (error) {
        parentPort.postMessage({ type: 'error', message: String(error?.message ?? error) });
    }
});
