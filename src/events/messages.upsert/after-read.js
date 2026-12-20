/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { classifyAfterRead, recordAfterReadObservation } from '../../lib/after-read-observe.js';

/**
 * Passive after-read ephemeral observation: record proven
 * afterReadDuration carriers and ephemeral settings from
 * incoming messages as metadata only. Nothing is expired,
 * deleted, or answered; Baileys keeps owning ephemeral
 * setting propagation itself.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} ctx - Handler context.
 * @param {import('../../store/index.js').StoreHandle} [ctx.store] - Store.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function amatiAfterRead(m, { store, logger }) {
    const classification = classifyAfterRead(m.message);
    if (!classification) {
        return;
    }
    const recorded = recordAfterReadObservation(store, m.message, classification);
    if (classification.afterRead) {
        logger?.info(
            { module: 'after-read', ...classification, recorded },
            'after-read ephemeral observed',
        );
    }
}
