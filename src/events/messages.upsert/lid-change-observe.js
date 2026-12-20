/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { classifyChangeLidStub, recordLidChangeObservation } from '../../lib/lid-change-observe.js';

/**
 * Passive CHANGE_LID stub observation. Nothing is
 * answered and no mapping is rewritten.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} ctx - Handler context.
 * @param {import('../../store/index.js').StoreHandle} [ctx.store] - Store.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function amatiStubChangeLid(m, { store, logger }) {
    const entry = classifyChangeLidStub(m.message);
    if (entry && recordLidChangeObservation(store, entry)) {
        logger?.info?.({ module: 'lid-change-observe', chat: entry.chat },
            'stub CHANGE_LID tercatat');
    }
}
