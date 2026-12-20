/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Patch fragment: decrypt-fail hide for poll edit, poll
 * add-option, and conditional reveal.
 *
 * Baileys 7.2.4 shouldHideDecryptFail
 * (lib/Socket/messages-send.js) hides a message a recipient
 * cannot decrypt only for secretEncryptedMessage types
 * EVENT_EDIT and MESSAGE_EDIT. WA Web's
 * decryptFailAttributeFromProtobuf also hides POLL_EDIT,
 * POLL_ADD_OPTION, and conditionalRevealMessage, so a
 * recipient without the parent secret (or the reveal key)
 * sees no "waiting for this message" placeholder for them.
 * The bundled proto already carries all four SecretEncType
 * values, so this only widens the set and adds the
 * conditionalRevealMessage check.
 *
 * Standalone fragment for the parent to merge into
 * scripts/patch-baileys-viewonce.js, e.g.:
 *
 *     import { applyDecryptFailHidePatchFile } from './patch-fragments/decrypt-fail-hide.js';
 *     failures.push(...applyDecryptFailHidePatchFile(baileys));
 *
 * Idempotent and fail-closed: an anchor that is neither
 * already patched nor present verbatim is reported, never
 * guessed at.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const HIDDEN_SET_BEFORE = `const HIDDEN_SECRET_ENC_TYPES = new Set([
    proto.Message.SecretEncryptedMessage.SecretEncType.EVENT_EDIT,
    proto.Message.SecretEncryptedMessage.SecretEncType.MESSAGE_EDIT
]);`;
const HIDDEN_SET_AFTER = `const HIDDEN_SECRET_ENC_TYPES = new Set([
    proto.Message.SecretEncryptedMessage.SecretEncType.EVENT_EDIT,
    proto.Message.SecretEncryptedMessage.SecretEncType.MESSAGE_EDIT,
    proto.Message.SecretEncryptedMessage.SecretEncType.POLL_EDIT,
    proto.Message.SecretEncryptedMessage.SecretEncType.POLL_ADD_OPTION
]);`;
const HIDE_RETURN_BEFORE = '    return !!(content.reactionMessage ||';
const HIDE_RETURN_AFTER = '    return !!(content.reactionMessage ||\n        content.conditionalRevealMessage ||';

/**
 * Apply the fragment to messages-send.js source text.
 *
 * @param {string} source - lib/Socket/messages-send.js contents.
 * @returns {{source: string, changed: boolean, failures: string[]}} Patched source and any anchor failures.
 */
export function applyDecryptFailHidePatch(source) {
    const failures = [];
    let patched = String(source);
    if (!patched.includes(HIDDEN_SET_AFTER)) {
        if (patched.includes(HIDDEN_SET_BEFORE)) {
            patched = patched.replace(HIDDEN_SET_BEFORE, HIDDEN_SET_AFTER);
        } else {
            failures.push('decrypt-fail-hide: HIDDEN_SECRET_ENC_TYPES anchor not found');
        }
    }
    if (!patched.includes('content.conditionalRevealMessage ||')) {
        if (patched.includes(HIDE_RETURN_BEFORE)) {
            patched = patched.replace(HIDE_RETURN_BEFORE, HIDE_RETURN_AFTER);
        } else {
            failures.push('decrypt-fail-hide: shouldHideDecryptFail return anchor not found');
        }
    }
    return { source: patched, changed: patched !== source, failures };
}

/**
 * Apply the fragment to a Baileys lib directory in place.
 *
 * @param {string} baileysLibDir - Path to node_modules/@whiskeysockets/baileys/lib.
 * @returns {string[]} Failure messages, empty on success.
 */
export function applyDecryptFailHidePatchFile(baileysLibDir) {
    const path = join(baileysLibDir, 'Socket', 'messages-send.js');
    let source;
    try {
        source = readFileSync(path, 'utf8');
    } catch (error) {
        return [`${path}: cannot read (${error.code ?? error.message})`];
    }
    const result = applyDecryptFailHidePatch(source);
    if (result.changed) {
        writeFileSync(path, result.source);
    }
    return result.failures.map((failure) => `${path}: ${failure}`);
}
