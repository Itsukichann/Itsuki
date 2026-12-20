/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { classifyLidMappingUpdate, recordLidChangeObservation } from '../../lib/lid-change-observe.js';

/**
 * Passive LID-change observation. The previous LID is
 * read from the store, but core events may already have
 * upserted the new mapping before handlers dispatch, in
 * which case the verdict reads same; a changed verdict
 * is only claimed when the store still holds the old
 * value. The mapping itself is never rewritten here.
 *
 * @param {object} payload - lid-mapping.update {pn, lid}.
 * @param {object} ctx - Handler context.
 * @param {import('../../store/index.js').StoreHandle} [ctx.store] - Store.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function amatiPerubahanLid(payload, { store, logger }) {
    const previousLid = payload?.pn ? store?.getLIDForPN?.(payload.pn) : undefined;
    const entry = classifyLidMappingUpdate(payload, previousLid);
    if (entry && recordLidChangeObservation(store, entry)) {
        logger?.info?.({ module: 'lid-change-observe', verdict: entry.verdict },
            'lid-mapping.update tercatat');
    }
}
