/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Inbound pin add-on validation. Baileys 7.2.4 decodes
 * pinInChatMessage but validates nothing inbound; pin-in-chat.js
 * reads the expiry and pin-observe.js logs it, accepting any
 * shape. This pure validator checks the fields a receiver can
 * prove locally: target key present, known type, duration in
 * the allowed set for a pin and zero/absent for an unpin,
 * sender timestamp not implausibly future, expiry still ahead,
 * and target chat matching the chat the pin arrived in when both
 * are known. It never pins, unpins, or answers.
 */

export const PIN_ADDON_DURATIONS = new Set([86400, 604800, 2592000]);
export const PIN_TYPE_PIN = 1;
export const PIN_TYPE_UNPIN = 2;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

function numberOf(value) {
    if (value === undefined || value === null) {
        return undefined;
    }
    const number = typeof value?.toNumber === 'function'
        ? value.toNumber()
        : Number(value);
    return Number.isFinite(number) ? number : undefined;
}

function pinOf(message) {
    let content = message?.message ?? message ?? {};
    for (let depth = 0; depth < 4; depth += 1) {
        const inner = content?.ephemeralMessage?.message
            ?? content?.viewOnceMessage?.message
            ?? content?.viewOnceMessageV2?.message;
        if (!inner) {
            break;
        }
        content = inner;
    }
    return { content: content ?? {}, pin: content?.pinInChatMessage };
}

/**
 * Validate one inbound pin add-on.
 *
 * @param {object} message - WAMessage or its content.
 * @param {object} [opts]
 * @param {number} [opts.now] - Epoch ms.
 * @param {string} [opts.chatJid] - Chat the pin arrived in.
 * @returns {object} Verdict: present, valid, kind, issues, expiresAtMs.
 */
export function validatePinAddon(message, opts = {}) {
    const now = opts.now ?? Date.now();
    const { content, pin } = pinOf(message);
    if (!pin || typeof pin !== 'object') {
        return { present: false, valid: false, kind: 'none', issues: ['no-pin-addon'] };
    }
    const issues = [];
    const type = typeof pin.type === 'string'
        ? { PIN_FOR_ALL: PIN_TYPE_PIN, UNPIN_FOR_ALL: PIN_TYPE_UNPIN }[pin.type]
        : numberOf(pin.type);
    const kind = type === PIN_TYPE_PIN ? 'pin' : type === PIN_TYPE_UNPIN ? 'unpin' : 'unknown';
    if (kind === 'unknown') {
        issues.push(`unknown-type:${pin.type ?? 'absent'}`);
    }
    if (!pin.key?.id) {
        issues.push('missing-target-id');
    }
    const targetChat = pin.key?.remoteJid;
    if (targetChat && opts.chatJid && targetChat !== opts.chatJid) {
        issues.push('target-chat-mismatch');
    }
    const duration = numberOf(pin.pinExpiryDuration)
        ?? numberOf(content.messageContextInfo?.messageAddOnDurationInSecs);
    if (kind === 'pin' && !PIN_ADDON_DURATIONS.has(duration)) {
        issues.push(`duration-not-allowed:${duration ?? 'absent'}`);
    }
    if (kind === 'unpin' && duration !== undefined && duration !== 0) {
        issues.push(`unpin-carries-duration:${duration}`);
    }
    const senderTimestampMs = numberOf(pin.senderTimestampMs);
    if (senderTimestampMs === undefined) {
        issues.push('missing-sender-timestamp');
    } else if (senderTimestampMs - now > MAX_FUTURE_SKEW_MS) {
        issues.push('sender-timestamp-in-future');
    }
    const expiresAtMs = kind === 'pin' && senderTimestampMs && duration
        ? senderTimestampMs + duration * 1000
        : undefined;
    if (expiresAtMs !== undefined && expiresAtMs <= now) {
        issues.push('already-expired');
    }
    return {
        present: true,
        valid: issues.length === 0,
        kind,
        targetId: pin.key?.id,
        duration,
        senderTimestampMs,
        expiresAtMs,
        issues,
    };
}
