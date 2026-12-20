/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Patch fragment: prekey-fetch 406 deleted-device eviction.
 *
 * Baileys 7.2.4 parseAndInjectE2ESessions injects the good
 * bundles, then throws the first per-user error. A removed
 * companion answers 406, stays in the device cache, and
 * every later send fetches and fails again. WA Web
 * (WAWebManageE2ESessionsJob) returns such devices as
 * deletedDevices and continues without them. Here a 406 on
 * a companion device (device != 0) evicts its session rows
 * and does not throw; any other error, and 406 on a
 * primary device, keeps the original throw.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const REPLACEMENTS = [
    [
        `    const nodes = [];
    let firstError;
    for (const user of getBinaryNodeChildren(getBinaryNodeChild(node, 'list'), 'user')) {
        try {
            assertNodeErrorFree(user);
            nodes.push(user);
        }
        catch (err) {
            firstError ?? (firstError = err);
        }
    }`,
        `    const nodes = [];
    let firstError;
    const deletedDevices = [];
    for (const user of getBinaryNodeChildren(getBinaryNodeChild(node, 'list'), 'user')) {
        try {
            assertNodeErrorFree(user);
            nodes.push(user);
        }
        catch (err) {
            // 406 on a companion means the device was removed;
            // evict it below instead of failing every send.
            const decoded406 = user.attrs.jid ? jidDecode(user.attrs.jid) : undefined;
            if (err?.data === 406 && decoded406 && (decoded406.device ?? 0) !== 0) {
                deletedDevices.push(user.attrs.jid);
            }
            else {
                firstError ?? (firstError = err);
            }
        }
    }`,
    ],
    [
        `    if (firstError) {
        throw firstError;
    }
};`,
        `    if (deletedDevices.length && typeof repository.deleteSession === 'function') {
        await repository.deleteSession(deletedDevices).catch(() => undefined);
    }
    if (firstError) {
        throw firstError;
    }
};`,
    ],
];

/**
 * @param {string} source - lib/Utils/signal.js contents.
 * @returns {{source: string, changed: boolean, failures: string[]}} Patched source and failures.
 */
export function applyPrekey406EvictPatch(source) {
    let result = source;
    let changed = false;
    const failures = [];
    for (const [from, to] of REPLACEMENTS) {
        if (result.includes(to)) {
            continue;
        }
        if (!result.includes(from)) {
            failures.push('prekey-406-evict anchor not found');
            continue;
        }
        result = result.replace(from, to);
        changed = true;
    }
    return { source: result, changed, failures };
}

/**
 * @param {string} baileysLibDir - Path to node_modules/@whiskeysockets/baileys/lib.
 * @returns {string[]} Failure messages, empty on success.
 */
export function applyPrekey406EvictPatchFile(baileysLibDir) {
    const path = join(baileysLibDir, 'Utils', 'signal.js');
    let source;
    try {
        source = readFileSync(path, 'utf8');
    } catch (error) {
        return [`${path}: cannot read (${error.code ?? error.message})`];
    }
    const result = applyPrekey406EvictPatch(source);
    if (result.changed && result.failures.length === 0) {
        writeFileSync(path, result.source);
    }
    return result.failures.map((failure) => `${path}: ${failure}`);
}
