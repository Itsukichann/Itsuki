/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { classifyAddonRevoke } from '../../lib/addon-revoke-classify.js';

export default {
    name: 'addonrevoke',
    aliases: ['revokeclass'],
    description: 'Klasifikasi revoke/removal add-on (mock lokal): .addonrevoke (owner saja).',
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
            ['revoke parent ber-add-on', { message: { protocolMessage: { type: 0, key: { id: 'A1' } } } }, { parent: { reactionMessage: { text: 'x' } }, queuedAddonKinds: ['reaction'] }],
            ['revoke biasa', { message: { protocolMessage: { type: 0, key: { id: 'A2' } } } }, {}],
            ['reaksi dicabut', { message: { reactionMessage: { text: '', key: { id: 'A3' } } } }, {}],
            ['unpin', { message: { pinInChatMessage: { type: 2, key: { id: 'A4' } } } }, {}],
            ['pesan biasa', { message: { conversation: 'halo' } }, {}],
        ];
        const lines = ['Klasifikasi revoke add-on (mock lokal, tidak ada state diubah):'];
        for (const [label, message, opts] of samples) {
            const verdict = classifyAddonRevoke(message, opts);
            lines.push(`- ${label}: ${verdict.kind} -> ${verdict.action}`);
        }
        lines.push('Hook masuk: panggil classifyAddonRevoke di jalur protocol REVOKE sebelum orphan queue di-flush.');
        await m.reply(lines.join('\n'));
    },
};
