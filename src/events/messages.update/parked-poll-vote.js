/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { observePollUpdates } from '../../lib/poll-parked-votes.js';

/**
 * Passive parked-vote bookkeeping: a decrypted vote for
 * an option the stored poll does not know yet is parked
 * for later resolution. The update itself is untouched
 * and no vote is re-emitted.
 *
 * @param {unknown} payload - Raw messages.update payload.
 * @param {object} ctx - Handler context.
 * @param {import('../../store/index.js').StoreHandle} [ctx.store] - Store.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function parkirVotePoll(payload, { store, logger }) {
    const parked = observePollUpdates(store, payload);
    for (const entry of parked) {
        logger?.info?.({ module: 'poll-parked-votes', pollId: entry.pollId, voter: entry.voter },
            'vote poll terparkir menunggu add-option');
    }
}
