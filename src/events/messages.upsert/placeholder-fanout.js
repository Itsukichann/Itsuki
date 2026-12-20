/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { resolvePlaceholder, trackPlaceholder } from '../../lib/placeholder-fanout.js';

/**
 * Track placeholder fanout stubs and validate their resend
 * response. Baileys requests the resend from the primary phone
 * itself (except sender_drop / bot / hosted fanout, which must
 * stay unrequested); this handler only records eligible
 * placeholders and logs when the real message lands in their
 * place, so a stub that never resolves is visible in the log
 * instead of silently empty. Masked and excluded placeholders
 * are logged once with their kind and never tracked.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} ctx - Handler context.
 * @param {import('../../store/index.js').StoreHandle} [ctx.store] - Store holding pending placeholders.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function lacakPlaceholder(m, { store, logger }) {
    if (m.placeholder) {
        const tracked = trackPlaceholder(store, m.message, m.placeholder);
        logger?.info(
            {
                module: 'placeholder-fanout',
                kind: m.placeholder.kind,
                type: m.placeholder.type,
                eligible: m.placeholder.eligible,
                tracked,
                group: m.isGroup,
            },
            'placeholder fanout received',
        );
        return;
    }
    const resolved = resolvePlaceholder(store, m.message);
    if (resolved) {
        logger?.info(
            {
                module: 'placeholder-fanout',
                type: resolved.type,
                waitedMs: resolved.waitedMs,
                group: m.isGroup,
            },
            'placeholder fanout resolved by resend',
        );
    }
}
