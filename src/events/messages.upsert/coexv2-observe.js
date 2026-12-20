/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { observeCoexV2Message } from '../../lib/coexv2-bot-secret-observe.js';

/**
 * Passive CoexV2 bot-secret observation: record bot
 * metadata existence only. No secret is stored and
 * nothing is requested or decrypted.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} ctx - Handler context.
 * @param {import('../../store/index.js').StoreHandle} [ctx.store] - Store.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function amatiCoexV2(m, { store, logger }) {
    const entry = observeCoexV2Message(store, m.message);
    if (entry) {
        logger?.info?.({ module: 'coexv2-observe', fields: entry.botMetadataFields, hasTargetId: entry.hasTargetId },
            'metadata CoexV2/bot tercatat');
    }
}
