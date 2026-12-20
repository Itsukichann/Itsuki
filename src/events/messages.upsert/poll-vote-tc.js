/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { observePollVoteTc } from '../../lib/poll-vote-tc.js';

/**
 * Passive poll-vote TC metadata observation: record the
 * pollNameHash/lastEditStanzaId a vote carries and how they
 * compare with the stored poll, plus the stanza id of any
 * received poll edit. Nothing is dropped, rejected, or
 * answered; Baileys' own vote handling is untouched.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} ctx - Handler context.
 * @param {import('../../store/index.js').StoreHandle} [ctx.store] - Store.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function amatiPollVoteTc(m, { store, logger }) {
    observePollVoteTc(m.message, { store, logger });
}
