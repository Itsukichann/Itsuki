/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { recordSyncdKeyShare, validateSyncdKeyShare } from '../../lib/syncd-key-share.js';

/**
 * Passive syncd key-share validation: classify incoming
 * APP_STATE_SYNC_KEY_SHARE protocol messages and record
 * metadata only. Baileys still stores the keys and re-syncs
 * blocked collections itself; nothing here answers, stores
 * key bytes, or interferes with that path.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} ctx - Handler context.
 * @param {import('../../store/index.js').StoreHandle} [ctx.store] - Store.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function amatiSyncdKeyShare(m, { store, logger }) {
    const verdict = validateSyncdKeyShare(m.message);
    if (!verdict) {
        return;
    }
    const recorded = recordSyncdKeyShare(store, m.message, verdict);
    const log = verdict.valid ? logger?.info : logger?.warn;
    log?.call(logger, { module: 'syncd-key-share', ...verdict, recorded },
        verdict.valid ? 'syncd key share valid' : 'syncd key share tidak valid');
}
