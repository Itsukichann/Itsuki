/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Patch fragment: retry-receipt prekey direct-distribution
 * marking. WA Web marks a one-time prekey handed out in a
 * retry receipt as uploaded and direct-distribution so it is
 * not offered again through another channel. Baileys has no
 * such marker; the private row must stay for decryption, so
 * this records metadata only in its own key category and
 * never deletes or alters the pre-key row.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FROM = `                ev.emit('creds.update', update);
            }
            await sendNode(receipt);`;
const TO = `                ev.emit('creds.update', update);
                await authState.keys.set({
                    'prekey-direct-distribution': {
                        [keyId]: { uploaded: true, directDistribution: true, at: Date.now() }
                    }
                }).catch(() => undefined);
            }
            await sendNode(receipt);`;

/**
 * @param {string} source - lib/Socket/messages-recv.js contents.
 * @returns {{source: string, changed: boolean, failures: string[]}} Patched source and failures.
 */
export function applyRetryPrekeyMarkingPatch(source) {
    if (source.includes(TO)) {
        return { source, changed: false, failures: [] };
    }
    if (!source.includes(FROM)) {
        return { source, changed: false, failures: ['retry-prekey-marking anchor not found'] };
    }
    return { source: source.replace(FROM, TO), changed: true, failures: [] };
}

/**
 * @param {string} baileysLibDir - Path to node_modules/@whiskeysockets/baileys/lib.
 * @returns {string[]} Failure messages, empty on success.
 */
export function applyRetryPrekeyMarkingPatchFile(baileysLibDir) {
    const path = join(baileysLibDir, 'Socket', 'messages-recv.js');
    let source;
    try {
        source = readFileSync(path, 'utf8');
    } catch (error) {
        return [`${path}: cannot read (${error.code ?? error.message})`];
    }
    const result = applyRetryPrekeyMarkingPatch(source);
    if (result.changed && result.failures.length === 0) {
        writeFileSync(path, result.source);
    }
    return result.failures.map((failure) => `${path}: ${failure}`);
}
