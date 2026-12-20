/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { isAutoreadEnabled } from '../../lib/autoread.js';

/**
 * Mark an incoming message read while autoread is enabled. The
 * dispatcher already skips the bot's own messages; group status
 * posts are skipped here because their keys carry no readable
 * chat. A failed receipt is swallowed: sending it must never
 * disturb message handling or raise an owner notice.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} ctx - Handler context.
 * @param {import('@whiskeysockets/baileys').WASocket} [ctx.suki] - Socket for sending the read receipt.
 * @param {import('../../store/index.js').StoreHandle} [ctx.store] - Own store facade holding the autoread setting.
 */
export async function tandaiDibaca(m, { suki, store }) {
    if (m.isGroupStatus === true || m.isSenderDrop === true || m.placeholder) {
        return;
    }
    if (!m.key?.id) {
        return;
    }
    if (!isAutoreadEnabled(store)) {
        return;
    }
    if (typeof suki?.readMessages !== 'function') {
        return;
    }
    try {
        await suki.readMessages([m.key]);
    } catch {
        // A failed receipt must never disturb handling.
    }
}
