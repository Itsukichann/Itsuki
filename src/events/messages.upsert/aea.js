/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { classifyAea, recordAeaObservation } from '../../lib/aea-observe.js';

/**
 * Passive AEA gossip observation: record hybrid/non-E2EE
 * attestation claims from messageContextInfo as metadata
 * only. Nothing is enforced or answered.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} ctx - Handler context.
 * @param {import('../../store/index.js').StoreHandle} [ctx.store] - Store.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function amatiAea(m, { store, logger }) {
    const classification = classifyAea(m.message);
    if (!classification) {
        return;
    }
    const recorded = recordAeaObservation(store, m.message, classification);
    if (classification.fromAttestation || classification.fromIcdc || !classification.carriersAgree) {
        logger?.info(
            { module: 'aea', ...classification, recorded },
            'AEA gossip observed',
        );
    }
}
