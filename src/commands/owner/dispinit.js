/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { normalizeDisappearingInitiator } from '../../lib/disappearing-initiator-normalize.js';

export default {
    name: 'dispinit',
    aliases: ['initiator'],
    description: 'Normalisasi initiator disappearing mode (mock lokal): .dispinit (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     */
    async run(m, runtime) {
        const samples = [
            ['changed in chat', { initiator: 1, trigger: 1 }, false],
            ['initiated by me, dari lawan', { initiator: 2, initiatedByMe: true }, false],
            ['initiated by other, dari lawan', { initiator: 3, initiatedByMe: false }, false],
            ['flag bertentangan', { initiator: 2, initiatedByMe: false }, false],
            ['tanpa mode', undefined, false],
        ];
        const lines = ['Normalisasi initiator disappearing (mock lokal):'];
        for (const [label, mode, fromMe] of samples) {
            const verdict = normalizeDisappearingInitiator(mode, fromMe);
            lines.push(`- ${label}: ${verdict.initiator} (trigger ${verdict.trigger}${verdict.consistent ? '' : ', flag bertentangan'})`);
        }
        await m.reply(lines.join('\n'));
    },
};
