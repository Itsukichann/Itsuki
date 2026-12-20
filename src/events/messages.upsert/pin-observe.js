/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { readPinInChat } from '../../lib/pin-in-chat.js';

/**
 * Passive pin-in-chat observation: log the addon expiry
 * (pinExpiryDuration, falling back to the add-on duration in
 * messageContextInfo) as metadata only. Nothing is pinned,
 * unpinned, answered, or re-emitted.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} ctx - Handler context.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function amatiPinInChat(m, { logger }) {
    const pin = readPinInChat(m.message);
    if (!pin) {
        return;
    }
    logger?.info(
        {
            module: 'pin-in-chat',
            chat: m.chat,
            targetId: pin.key?.id,
            type: pin.type,
            pinExpiryDuration: pin.pinExpiryDuration,
            expiresAtMs: pin.expiresAtMs,
        },
        'pin-in-chat observed',
    );
}
