/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Patch fragment: status session-scope SEND for Baileys 7.2.4.
 *
 * NOT wired into patch-baileys-viewonce.js. Applying it is a
 * deliberate, separate step: anchors must first be verified
 * against the installed 7.2.4 tree, then one small-audience
 * live status must decrypt before the mode toggle stays on.
 *
 * Baileys 7.2.4 already has the receive half: decryptMessage
 * accepts sessionScope 'status' against a separate _status
 * session row, validateSession/deleteSession understand the
 * scope, and scopedSignalStore locks both rows together and
 * clears the sibling ratchet on identity replacement. The
 * send half is missing only in plumbing: encryptMessage and
 * injectE2ESession hardcode the default store, assertSessions
 * validates and injects in the default store, and the status
 * fanout in relayMessageInternal never scopes its sender-key
 * distributions or attaches <meta session_scope="status"/>.
 *
 * This fragment adds exactly that plumbing, gated at runtime:
 * distributions are scoped only for status@broadcast when
 * config.getStatusSessionMode() is 2 (sender) or 3 (forced)
 * and the repository advertises both scoped capabilities.
 * Every other path keeps the default store, including group
 * and broadcast-list sender-key fanout, status reactions,
 * group status, and retry resends. A retry resend is
 * addressed to the requesting device, not status@broadcast,
 * so receivers decrypt it in the default scope; scoping it
 * would break the resend it is meant to repair.
 *
 * The meta node is merged into the first existing <meta>
 * child when one is present, because the receiver reads
 * session_scope from the first meta child only. It is added
 * only when at least one scoped distribution node was
 * actually produced, so a stanza whose distributions all
 * failed carries no meta and stays a plain skmsg send.
 *
 * Reversing is a config change, not a data migration: mode
 * back to 1 returns every send to the default store, the
 * _status rows stay harmlessly beside the chat rows, and
 * sender-key memory needs no reset because each stanza is
 * self-consistent (meta present exactly when its
 * distributions were encrypted in the status scope).
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const LIBSIGNAL_REPLACEMENTS = [
    [
        'supportsStatusSessions: true,',
        `supportsStatusSessions: true,
        supportsStatusSessionEncrypt: true,
        supportsStatusSessionInject: true,`,
    ],
    [
        'async encryptMessage({ jid, data }) {',
        `async encryptMessage({ jid, data, sessionScope }) {
            if (sessionScope !== undefined && sessionScope !== 'status') {
                throw new Error('Unsupported session scope');
            }`,
    ],
    [
        'await encrypt(store, await wireAddress(jid), data, options)',
        "await encrypt(sessionScope === 'status' ? statusStore : store, await wireAddress(jid), data, options)",
    ],
    [
        'async injectE2ESession({ jid, session }) {',
        `async injectE2ESession({ jid, session, sessionScope }) {
            if (sessionScope !== undefined && sessionScope !== 'status') {
                throw new Error('Unsupported session scope');
            }`,
    ],
];

const SIGNAL_UTIL_REPLACEMENTS = [
    [
        'export const parseAndInjectE2ESessions = async (node, repository) => {',
        'export const parseAndInjectE2ESessions = async (node, repository, sessionScope) => {',
    ],
    [
        'await repository.injectE2ESession({',
        `await repository.injectE2ESession({
                sessionScope,`,
    ],
];

const MESSAGES_SEND_REPLACEMENTS = [
    [
        'const assertSessions = async (jids, force) => {',
        'const assertSessions = async (jids, force, sessionScope) => {',
    ],
    [
        'const sessionValidation = await signalRepository.validateSession(jid);',
        'const sessionValidation = await signalRepository.validateSession(jid, sessionScope);',
    ],
    [
        'await parseAndInjectE2ESessions(result, signalRepository);',
        'await parseAndInjectE2ESessions(result, signalRepository, sessionScope);',
    ],
    [
        'const assertSessionsForSend = async (jids) => {',
        'const assertSessionsForSend = async (jids, sessionScope) => {',
    ],
    [
        'await assertSessions(jids);',
        'await assertSessions(jids, undefined, sessionScope);',
    ],
    [
        'optional = false',
        'optional = false, sessionScope',
    ],
    [
        'signalRepository.encryptMessage({ jid, data: bytes })',
        'signalRepository.encryptMessage({ jid, data: bytes, sessionScope })',
    ],
    [
        'const sessionError = await assertSessionsForSend(senderKeyRecipients);',
        `const statusSessionScope = isStatus
                            && (config.getStatusSessionMode?.() ?? 1) >= 2
                            && signalRepository.supportsStatusSessionEncrypt === true
                            && signalRepository.supportsStatusSessionInject === true
                            ? 'status'
                            : undefined;
                        const sessionError = await assertSessionsForSend(senderKeyRecipients, statusSessionScope);`,
    ],
    [
        'const result = await createParticipantNodes(senderKeyRecipients, senderKeyMsg, extraAttrs).catch(',
        'const result = await createParticipantNodes(senderKeyRecipients, senderKeyMsg, extraAttrs, undefined, false, statusSessionScope).catch(',
    ],
    [
        `participants.push(...result.nodes);
                        senderKeyMemoryUpdate = result.nodes.length`,
        `participants.push(...result.nodes);
                        if (statusSessionScope === 'status' && result.nodes.length) {
                            const existingMeta = binaryNodeContent.find((node) => node.tag === 'meta');
                            if (existingMeta) {
                                existingMeta.attrs.session_scope = 'status';
                            }
                            else {
                                binaryNodeContent.push({ tag: 'meta', attrs: { session_scope: 'status' } });
                            }
                        }
                        senderKeyMemoryUpdate = result.nodes.length`,
    ],
];

/**
 * Apply exact-anchor replacements, all or nothing per file.
 * An anchor that is missing, or that matches more than once,
 * fails the whole file and leaves the source untouched, so a
 * Baileys upgrade can never half-apply this fragment.
 *
 * @param {string} source - Compiled Baileys file contents.
 * @param {string[][]} replacements - [anchor, replacement] pairs.
 * @param {string} label - File label for failure messages.
 * @returns {{source: string, changed: boolean, failures: string[]}} Patched source and failures.
 */
function applyReplacements(source, replacements, label) {
    let result = source;
    let changed = false;
    const failures = [];
    for (const [from, to] of replacements) {
        if (result.includes(to)) {
            continue;
        }
        const occurrences = result.split(from).length - 1;
        if (occurrences !== 1) {
            failures.push(`${label} anchor matched ${occurrences} times: ${from.slice(0, 80)}`);
            continue;
        }
        result = result.replace(from, to);
        changed = true;
    }
    if (failures.length > 0) {
        return { source, changed: false, failures };
    }
    return { source: result, changed, failures };
}

/**
 * @param {string} source - lib/Signal/libsignal.js contents.
 * @returns {{source: string, changed: boolean, failures: string[]}} Patched source and failures.
 */
export function applyStatusScopeLibsignalPatch(source) {
    const result = applyReplacements(source, LIBSIGNAL_REPLACEMENTS, 'libsignal');
    if (result.failures.length > 0 || !result.changed) {
        return result;
    }
    const bundle = /processPreKeyBundle\(\s*store,/g;
    const matches = result.source.match(bundle) ?? [];
    if (matches.length !== 1) {
        return {
            source,
            changed: false,
            failures: [`libsignal processPreKeyBundle store anchor matched ${matches.length} times`],
        };
    }
    return {
        ...result,
        source: result.source.replace(
            bundle,
            "processPreKeyBundle(sessionScope === 'status' ? statusStore : store,",
        ),
    };
}

/**
 * @param {string} source - lib/Utils/signal.js contents.
 * @returns {{source: string, changed: boolean, failures: string[]}} Patched source and failures.
 */
export function applyStatusScopeSignalUtilPatch(source) {
    return applyReplacements(source, SIGNAL_UTIL_REPLACEMENTS, 'signal util');
}

/**
 * @param {string} source - lib/Socket/messages-send.js contents.
 * @returns {{source: string, changed: boolean, failures: string[]}} Patched source and failures.
 */
export function applyStatusScopeMessagesSendPatch(source) {
    return applyReplacements(source, MESSAGES_SEND_REPLACEMENTS, 'messages-send');
}

const FILES = [
    [['Signal', 'libsignal.js'], applyStatusScopeLibsignalPatch],
    [['Utils', 'signal.js'], applyStatusScopeSignalUtilPatch],
    [['Socket', 'messages-send.js'], applyStatusScopeMessagesSendPatch],
];

/**
 * Apply the fragment to an installed Baileys lib directory.
 * All three files are patched in memory first; nothing is
 * written unless every anchor in every file matched, so the
 * installed tree is never left with scoped encrypt but
 * unscoped injection, or the reverse.
 *
 * @param {string} baileysLibDir - Path to node_modules/@whiskeysockets/baileys/lib.
 * @returns {string[]} Failure messages, empty on success.
 */
export function applyStatusScopeSendPatchFiles(baileysLibDir) {
    const planned = [];
    const failures = [];
    for (const [parts, apply] of FILES) {
        const path = join(baileysLibDir, ...parts);
        let source;
        try {
            source = readFileSync(path, 'utf8');
        } catch (error) {
            failures.push(`${path}: cannot read (${error.code ?? error.message})`);
            continue;
        }
        const result = apply(source);
        failures.push(...result.failures.map((failure) => `${path}: ${failure}`));
        planned.push({ path, ...result });
    }
    if (failures.length > 0) {
        return failures;
    }
    for (const { path, source, changed } of planned) {
        if (changed) {
            writeFileSync(path, source);
        }
    }
    return [];
}
