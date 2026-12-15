/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { execFile } from 'node:child_process';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { BotError } from './errors.js';

const CHECK_TIMEOUT_MS = 10_000;
const MAX_DETAIL_CHARS = 500;

/**
 * Resolve a chat-supplied path inside the bot directory.
 * Nested paths are allowed; absolute paths, parent references,
 * empty segments, and NUL bytes are rejected, and the resolved
 * target must stay inside the bot directory.
 *
 * @param {string} input - Path as typed in chat.
 * @returns {string | undefined} Absolute target, or undefined when invalid.
 */
export function resolveBotPath(input) {
    const trimmed = typeof input === 'string' ? input.trim() : '';
    if (trimmed === '' || trimmed.includes('\0')) {
        return undefined;
    }
    if (trimmed.startsWith('/') || trimmed.startsWith('\\') || /^[A-Za-z]:/.test(trimmed)) {
        return undefined;
    }
    const parts = trimmed.split(/[\\/]+/);
    if (parts.some((part) => part === '' || part === '..')) {
        return undefined;
    }
    const rootDir = resolve();
    const target = resolve(rootDir, ...parts);
    if (target === rootDir || !target.startsWith(rootDir + sep)) {
        return undefined;
    }
    return target;
}

/**
 * Whether the target is a JavaScript file, the only kind that
 * gets a syntax check before it is saved.
 *
 * @param {string} target - Resolved target path.
 * @returns {boolean} True for `.js` files.
 */
export function isJavaScriptFile(target) {
    return target.toLowerCase().endsWith('.js');
}

function firstChars(text) {
    return text.length > MAX_DETAIL_CHARS ? `${text.slice(0, MAX_DETAIL_CHARS)}…` : text;
}

async function runNodeCheck(file, displayName) {
    try {
        await new Promise((resolvePromise, reject) => {
            execFile(
                process.execPath,
                ['--check', file],
                { timeout: CHECK_TIMEOUT_MS, windowsHide: true },
                (error) => {
                    if (error) {
                        reject(error);
                    } else {
                        resolvePromise();
                    }
                },
            );
        });
        return { ok: true };
    } catch (error) {
        if (error?.code === 'ETIMEDOUT') {
            return { ok: false, detail: 'pemeriksaan syntax kehabisan waktu (10 detik).' };
        }
        const raw = typeof error?.stderr === 'string' && error.stderr !== ''
            ? error.stderr
            : (error?.message ?? String(error));
        return { ok: false, detail: firstChars(raw.replaceAll(basename(file), displayName).trim()) };
    }
}

/**
 * Parse `code` with the current Node binary, without executing
 * it. The scratch file lives beside the destination so the
 * nearest package.json applies, exactly as it would for the
 * saved file.
 *
 * @param {string} code - Source text to check.
 * @param {string} target - Destination the code would be saved to.
 * @returns {Promise<{ ok: boolean, detail?: string }>} Parse outcome.
 */
export async function checkJavaScriptSyntax(code, target) {
    const scratch = join(dirname(target), `.save-check-${randomUUID()}.js`);
    try {
        await mkdir(dirname(target), { recursive: true });
        await writeFile(scratch, code, 'utf8');
    } catch (error) {
        throw new BotError('syntax-scratch-write', 'could not stage the file for syntax checking', { cause: error });
    }
    try {
        return await runNodeCheck(scratch, basename(target));
    } finally {
        await unlink(scratch).catch(() => {});
    }
}

/**
 * Write bytes to a target inside the bot directory, creating parent
 * directories. Used for content that needs no syntax check.
 *
 * @param {string} target - Resolved target from `resolveBotPath`.
 * @param {Buffer} data - Bytes to write.
 * @returns {Promise<number>} Bytes written.
 */
export async function writeSavedFile(target, data) {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
    return data.length;
}

/**
 * Save JavaScript source only when it parses. The code is
 * checked in a scratch file beside the destination, then moved
 * into place, so a syntax error never leaves a file behind.
 *
 * @param {string} target - Resolved target from `resolveBotPath`.
 * @param {string} code - Source text to save.
 * @returns {Promise<{ ok: boolean, bytes?: number, detail?: string }>} Save outcome.
 */
export async function writeCheckedJavaScript(target, code) {
    await mkdir(dirname(target), { recursive: true });
    const scratch = join(dirname(target), `.save-check-${randomUUID()}.js`);
    try {
        await writeFile(scratch, code, 'utf8');
    } catch (error) {
        throw new BotError('syntax-scratch-write', 'could not stage the file for syntax checking', { cause: error });
    }
    const checked = await runNodeCheck(scratch, basename(target));
    if (!checked.ok) {
        await unlink(scratch).catch(() => {});
        return checked;
    }
    try {
        await rename(scratch, target);
    } catch (error) {
        await unlink(scratch).catch(() => {});
        throw new BotError('save-rename', 'checked file could not be moved into place', { cause: error });
    }
    return { ok: true, bytes: Buffer.byteLength(code, 'utf8') };
}
