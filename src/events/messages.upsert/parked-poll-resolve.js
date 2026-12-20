/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { resolveParkedPollVotes } from '../../lib/poll-parked-votes.js';

/**
 * Recheck parked votes when a poll creation (or a
 * decrypted add-option shape) lands in the store. The
 * add-option receive path in core events appends the
 * option before handlers run, so resolution here sees
 * the updated stored poll; .parkedvotes rechecks too.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} ctx - Handler context.
 * @param {import('../../store/index.js').StoreHandle} [ctx.store] - Store.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function resolusiVoteTerparkir(m, { store, logger }) {
    const content = m.message?.message;
    const isPoll = !!content && Object.keys(content).some((field) => field.startsWith('pollCreationMessage'));
    const addOption = content?.pollAddOptionMessage;
    if (!isPoll && !addOption) {
        return;
    }
    const pollKey = addOption?.pollCreationMessageKey ?? m.key;
    const changed = resolveParkedPollVotes(store, pollKey, {
        addOptionAtMs: addOption ? Number(m.message?.messageTimestamp) * 1000 || undefined : undefined,
    });
    for (const entry of changed) {
        logger?.info?.({ module: 'poll-parked-votes', pollId: entry.pollId, state: entry.state },
            'vote terparkir teresolusi');
    }
}
