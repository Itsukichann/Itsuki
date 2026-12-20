/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { normalizeMessageContent, proto } from '@whiskeysockets/baileys';

/**
 * Pin-in-chat addon expiry. Baileys 7.2.4 sends the duration
 * only as messageContextInfo.messageAddOnDurationInSecs and
 * never reads it back; WA Web also carries it as
 * pinExpiryDuration on the pin addon itself. Reading accepts
 * either carrier (pinExpiryDuration first) and never throws,
 * so an unreadable pin is simply not observed. Sending goes
 * through Baileys' pin content with both names set; the
 * postinstall patch writes pinExpiryDuration into the proto
 * when the installed schema carries it and keeps
 * messageAddOnDurationInSecs either way.
 */

export const PIN_DURATIONS = new Set([86400, 604800, 2592000]);

function numberOf(value) {
    if (value === undefined || value === null) {
        return undefined;
    }
    const number = typeof value?.toNumber === 'function'
        ? value.toNumber()
        : Number(value);
    return Number.isFinite(number) ? number : undefined;
}

/**
 * Read a pin-in-chat addon from an incoming message.
 *
 * @param {object} message - WAMessage or its message content.
 * @returns {{key: object|undefined, type: number|undefined, senderTimestampMs: number|undefined, pinExpiryDuration: number|undefined, expiresAtMs: number|undefined}|null}
 *     Pin details, or null when the message carries no pin addon.
 */
export function readPinInChat(message) {
    try {
        const content = normalizeMessageContent(message?.message ?? message) ?? {};
        const pin = content.pinInChatMessage;
        if (!pin || typeof pin !== 'object') {
            return null;
        }
        const pinExpiryDuration = numberOf(pin.pinExpiryDuration)
            ?? numberOf(content.messageContextInfo?.pinExpiryDuration)
            ?? numberOf(content.messageContextInfo?.messageAddOnDurationInSecs)
            ?? numberOf(message?.messageContextInfo?.messageAddOnDurationInSecs);
        const senderTimestampMs = numberOf(pin.senderTimestampMs);
        return {
            key: pin.key && typeof pin.key === 'object' ? pin.key : undefined,
            type: numberOf(pin.type),
            senderTimestampMs,
            pinExpiryDuration,
            expiresAtMs: pinExpiryDuration > 0 && senderTimestampMs > 0
                ? senderTimestampMs + pinExpiryDuration * 1000
                : undefined,
        };
    } catch {
        return null;
    }
}

/**
 * Build Baileys pin content carrying the expiry under both
 * names WA clients use. Unpin always carries duration 0.
 *
 * @param {object} key - Pinned message key.
 * @param {number} type - proto.PinInChat.Type value.
 * @param {number} [time] - Pin duration in seconds.
 * @returns {object} Content for sendMessage.
 */
export function buildPinContent(key, type, time) {
    const pinExpiryDuration = type === proto.PinInChat.Type.PIN_FOR_ALL ? time : 0;
    return { pin: key, type, time: pinExpiryDuration, pinExpiryDuration };
}
