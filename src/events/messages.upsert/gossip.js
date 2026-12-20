/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { classifyGossip, recordGossipObservation } from '../../lib/gossip-observe.js';

/**
 * Passive bot-group gossip observation: record which bot
 * participants a group message secret belongs to, metadata
 * only. Nothing is cached for decrypt decisions or answered.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} ctx - Handler context.
 * @param {import('../../store/index.js').StoreHandle} [ctx.store] - Store.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function amatiGossip(m, { store, logger }) {
    const classification = classifyGossip(m.message);
    if (!classification) {
        return;
    }
    const recorded = recordGossipObservation(store, m.message, classification);
    logger?.info(
        { module: 'gossip', ...classification, recorded },
        'bot-group gossip observed',
    );
}
