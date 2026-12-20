/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Placeholder fanout classification. When a linked device cannot
 * be given a message directly, WhatsApp delivers a placeholder
 * instead of the content: WA Web names the fanout kinds in
 * WAWebUnavailableFanoutPlaceholderType (fanout,
 * bot_unavailable_fanout, hosted_unavailable_fanout,
 * view_once_unavailable_fanout, acp_unavailable_fanout) and
 * renders them in WAWebPlaceholder, while the proto carries a
 * placeholderMessage (MASK_LINKED_DEVICES) for content masked
 * from linked devices.
 *
 * Baileys 7.2.4 already owns the resend itself: a CIPHERTEXT
 * stub whose content is absent from the stanza triggers
 * requestPlaceholderResend (peer-data-operation to the primary
 * phone), except for sender_drop / bot / hosted fanout and
 * messages older than its placeholder age cap, and the phone's
 * placeholderMessageResendResponse is decoded and re-emitted as
 * an ordinary messages.upsert. What Baileys does not do is tell
 * the bot which kind arrived, and its stub can land in the
 * store on top of the real message. This module only classifies
 * so the store can refuse that overwrite, the context can flag
 * placeholders, and a pending eligible placeholder can be
 * matched against the real message when the resend lands. It
 * never sends a second resend request: Baileys' cache dedupes
 * its own, and the excluded kinds must stay unrequested.
 */

const CIPHERTEXT_STUB = 2;
const ABSENT_TEXT = 'Message absent from node';

const EXCLUDED_REASONS = new Set([
    'sender_drop',
    'bot_unavailable_fanout',
    'hosted_unavailable_fanout',
    'hosted',
]);

const PENDING_SETTING = 'placeholder-fanout-pending';
const PENDING_TTL_MS = 24 * 60 * 60 * 1000;
const PENDING_MAX = 200;

function unwrap(content) {
    let current = content;
    for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
        const inner = current.ephemeralMessage?.message
            ?? current.viewOnceMessage?.message
            ?? current.viewOnceMessageV2?.message
            ?? current.documentWithCaptionMessage?.message;
        if (!inner) {
            return current;
        }
        current = inner;
    }
    return current;
}

function viewOnceStub(content) {
    const body = content?.imageMessage
        ?? content?.videoMessage
        ?? content?.audioMessage;
    if (!body?.viewOnce) {
        return false;
    }
    return !(body.mediaKey && (body.directPath || body.url));
}

/**
 * Whether stored content is only a placeholder, so a real
 * message must replace it and it must never replace a real one.
 *
 * @param {object} content - Message protobuf content.
 * @returns {boolean} True for masked or view-once stub content.
 */
export function isPlaceholderContent(content) {
    const unwrapped = unwrap(content);
    return Boolean(unwrapped?.placeholderMessage) || viewOnceStub(unwrapped);
}

/**
 * Classify one incoming message as a placeholder, if it is one.
 *
 * @param {object} message - Full WAMessage ({key, message, ...}).
 * @returns {{kind: string, type: string, eligible: boolean} | undefined} Classification.
 */
export function classifyPlaceholder(message) {
    const content = unwrap(message?.message);
    if (content?.placeholderMessage) {
        const raw = content.placeholderMessage.type;
        return {
            kind: 'masked',
            type: typeof raw === 'string' ? raw : 'MASK_LINKED_DEVICES',
            eligible: false,
        };
    }
    if (viewOnceStub(content)) {
        return { kind: 'view-once', type: 'view_once_unavailable_fanout', eligible: true };
    }
    const params = Array.isArray(message?.messageStubParameters)
        ? message.messageStubParameters
        : [];
    if (Number(message?.messageStubType) === CIPHERTEXT_STUB && params[0] === ABSENT_TEXT) {
        const reason = typeof params[1] === 'string' && params[1] !== ''
            && !/^[\d.-]+$/.test(params[1]) && params[1].length < 64
            ? params[1]
            : undefined;
        return {
            kind: 'fanout',
            type: reason ?? 'fanout',
            eligible: !EXCLUDED_REASONS.has(reason),
        };
    }
    return undefined;
}

function pendingKey(key) {
    return `${key?.remoteJid ?? ''}\n${key?.id ?? ''}\n${key?.fromMe === true ? 1 : 0}`;
}

function readPending(store, now) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(PENDING_SETTING) ?? '[]');
        if (!Array.isArray(parsed)) {
            return [];
        }
        return parsed.filter((entry) => entry
            && typeof entry.key === 'string'
            && Number.isFinite(entry.at)
            && now - entry.at < PENDING_TTL_MS);
    } catch {
        return [];
    }
}

function writePending(store, entries) {
    try {
        if (entries.length === 0) {
            store?.deleteSetting?.(PENDING_SETTING);
        } else {
            store?.setSetting?.(PENDING_SETTING, JSON.stringify(entries.slice(-PENDING_MAX)));
        }
    } catch {
        // Pending tracking is observability; never disturb handling.
    }
}

/**
 * Remember an eligible placeholder so its resend response can
 * be validated when the real message lands. Excluded kinds are
 * never tracked: no response is coming for them.
 *
 * @param {object} store - Bot store facade.
 * @param {object} message - Full WAMessage.
 * @param {object} classification - classifyPlaceholder result.
 * @returns {boolean} True when tracked.
 */
export function trackPlaceholder(store, message, classification) {
    if (!classification?.eligible || !message?.key?.remoteJid || !message?.key?.id) {
        return false;
    }
    const now = Date.now();
    const entries = readPending(store, now)
        .filter((entry) => entry.key !== pendingKey(message.key));
    entries.push({ key: pendingKey(message.key), type: classification.type, at: now });
    writePending(store, entries);
    return true;
}

/**
 * Match a real incoming message against tracked placeholders.
 *
 * @param {object} store - Bot store facade.
 * @param {object} message - Full WAMessage.
 * @returns {{type: string, waitedMs: number} | undefined} Resolved placeholder.
 */
export function resolvePlaceholder(store, message) {
    if (!message?.key?.remoteJid || !message?.key?.id || classifyPlaceholder(message)) {
        return undefined;
    }
    const now = Date.now();
    const entries = readPending(store, now);
    const index = entries.findIndex((entry) => entry.key === pendingKey(message.key));
    if (index === -1) {
        return undefined;
    }
    const [entry] = entries.splice(index, 1);
    writePending(store, entries);
    return { type: entry.type, waitedMs: now - entry.at };
}
