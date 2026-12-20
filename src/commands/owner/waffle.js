/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    classifyWaffleIssuance,
    formatPreflightVerdict,
} from '../../lib/credential-issuance-preflight.js';
import {
    observeWaffleLink,
    waffleLinkMockSelfTest,
} from '../../lib/waffle-link-observe.js';

export default {
    name: 'waffle',
    aliases: ['wafflelink', 'waffleobs'],
    description: 'Observasi status link Waffle pada pesan yang di-reply dan preflight issuance, tanpa issuance/link apa pun: .waffle [preflight|mock] (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} [runtime.store] - Bot store.
     * @param {string[]} [runtime.args] - Words after the command.
     */
    async run(m, runtime) {
        if (String(runtime?.args?.[0] ?? '').toLowerCase() === 'mock') {
            const result = waffleLinkMockSelfTest();
            await m.reply([`Self-test observasi Waffle: ${result.ok ? 'lulus' : 'GAGAL'}`, ...result.checks.map((check) => `- ${check}`)].join('\n'));
            return;
        }
        let message = m.quoted?.message;
        if (m.quoted?.key?.id && runtime?.store?.getMessage) {
            const stored = runtime.store.getMessage(m.quoted.key);
            if (stored) {
                message = stored?.message ?? stored;
            }
        }
        const result = observeWaffleLink(message ?? m.message?.message);
        const lines = [
            `Status Waffle teramati: ${result.state}`,
            `Proof WA_WAFFLE: ${result.waffleProofCount}, marker: ${result.markers.join(', ') || 'tidak ada'}`,
            result.note,
        ];
        if (String(runtime?.args?.[0] ?? '').toLowerCase() === 'preflight') {
            lines.push('', 'Preflight issuance:', ...formatPreflightVerdict(classifyWaffleIssuance({
                observedState: result.state,
            })));
        }
        await m.reply(lines.join('\n'));
    },
};
