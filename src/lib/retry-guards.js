/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { isIdentityCutoff } from './identity-cutoff.js';

/**
 * Retry-resend guards (WAWebResendUserMsg,
 * WAWebProcessRetryKeyBundle, WAWebAddonRetryRequestUtils).
 * Baileys resends whatever getMessage returns: no expiry, no
 * revoked check, no identity cutoff. WA Web refuses resends
 * past its window, never resends original revoked content,
 * and refuses when the requester's identity was replaced
 * (cutoff). Addon resends are classified only: bot addons are
 * already stored dual-encrypted (encPayload/encIv inside the
 * pairwise/sender-key relay), so re-encrypting the inner
 * payload without live evidence would break decryption.
 */

export const RETRY_RESEND_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

const ADDON_FIELDS = [
    'encCommentMessage',
    'encReactionMessage',
    'pollUpdateMessage',
    'eventResponseMessage',
    'secretEncryptedMessage',
];

/**
 * @param {object} content - Stored message content.
 * @returns {object} Addon retry classification.
 */
export function classifyAddonRetry(content) {
    const field = ADDON_FIELDS.find((name) => content?.[name]);
    if (!field) {
        return { isAddon: false, field: null, dualEncrypted: false, action: 'ordinary-resend' };
    }
    const value = content[field];
    const dualEncrypted = Boolean(value?.encPayload && value?.encIv);
    return {
        isAddon: true,
        field,
        dualEncrypted,
        action: dualEncrypted ? 'resend-as-stored' : 'observe-only',
    };
}

function isRevoked(content) {
    const protocol = content?.protocolMessage;
    return protocol?.type === 0 || protocol?.type === 'REVOKE';
}

function storedTimestampMs(store, key) {
    try {
        const rows = store?.listMessages?.(key.remoteJid, 200) ?? [];
        const row = rows.find((entry) => entry?.key?.id === key.id);
        const stamp = Number(row?.messageTimestamp);
        return Number.isFinite(stamp) && stamp > 0 ? stamp * 1000 : null;
    } catch {
        return null;
    }
}

/**
 * Decide whether a stored message may be resent on retry.
 *
 * @param {object} options
 * @param {object} options.store - Bot store.
 * @param {object} options.key - Message key from the retry.
 * @param {object} options.content - Stored content.
 * @param {number} [options.now] - Epoch ms.
 * @returns {{ allowed: boolean, reason: string, addon: object }}
 */
export function evaluateRetryResend({ store, key, content, now = Date.now() }) {
    const addon = classifyAddonRetry(content);
    if (!content) {
        return { allowed: false, reason: 'not-stored', addon };
    }
    if (isRevoked(content)) {
        return { allowed: false, reason: 'revoked', addon };
    }
    const requesters = [key?.participant, key?.remoteJid].filter(Boolean);
    if (store && requesters.length && isIdentityCutoff(store, requesters)) {
        return { allowed: false, reason: 'identity-cutoff', addon };
    }
    const stamp = key ? storedTimestampMs(store, key) : null;
    if (stamp && now - stamp > RETRY_RESEND_MAX_AGE_MS) {
        return { allowed: false, reason: 'expired', addon };
    }
    return { allowed: true, reason: 'ok', addon };
}

/**
 * getMessage wrapper enforcing the guards. Note Baileys'
 * recent-message cache can still answer inside Baileys; the
 * retry gate patch covers requester eligibility there.
 *
 * @param {object} options
 * @param {object} options.store - Bot store.
 * @param {import('pino').Logger} [options.logger]
 * @returns {(key: object) => Promise<object|undefined>} Guarded lookup.
 */
export function createGuardedGetMessage({ store, logger }) {
    const log = logger?.child({ module: 'retry-guards' });
    return async (key) => {
        const content = store.getMessage(key);
        const verdict = evaluateRetryResend({ store, key, content });
        if (!verdict.allowed) {
            if (content) {
                log?.info({ reason: verdict.reason, chat: key?.remoteJid }, 'retry resend refused');
            }
            return undefined;
        }
        return content;
    };
}

/**
 * Dry-run scan for stale simple-signal bot session/identity
 * rows (WAWebAgentSignalDataCleanup). Counts only; deletes
 * nothing, because the exact Baileys address shape for @bot
 * rows must be proven live before any purge.
 *
 * @param {object} keys - Signal key store with listIds/list.
 * @returns {Promise<object>} Counts per type.
 */
export async function botSessionCleanupDryRun(keys) {
    const result = { session: 0, identity: 0, examples: [] };
    for (const type of ['session', 'identity']) {
        try {
            if (typeof keys?.listIds === 'function') {
                for await (const id of keys.listIds(type)) {
                    if (isBotSignalId(id)) {
                        result[type] += 1;
                        if (result.examples.length < 10) {
                            result.examples.push(`${type}:${id}`);
                        }
                    }
                }
            }
        } catch {
            result[type] = -1;
        }
    }
    return result;
}

/**
 * @param {unknown} id - Signal store id.
 * @returns {boolean} True for @bot agent addresses.
 */
export function isBotSignalId(id) {
    const text = String(id ?? '');
    return text.includes('@bot') || /(^|[._])bot([._]|$)/.test(text) && /^\d{10,}/.test(text);
}
