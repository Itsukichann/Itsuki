/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    aiProvenanceMockSelfTest,
    readAiProvenance,
} from '../../lib/ai-provenance.js';

export default {
    name: 'aiprov',
    aliases: ['provenance', 'aiprovenance'],
    description: 'Baca marker provenance AI pada pesan yang di-reply, tanpa klaim terverifikasi: .aiprov [mock] (owner saja).',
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
            const result = aiProvenanceMockSelfTest();
            await m.reply([`Self-test provenance AI: ${result.ok ? 'lulus' : 'GAGAL'}`, ...result.checks.map((check) => `- ${check}`)].join('\n'));
            return;
        }
        let message = m.quoted?.message;
        if (m.quoted?.key?.id && runtime?.store?.getMessage) {
            const stored = runtime.store.getMessage(m.quoted.key);
            if (stored) {
                message = stored?.message ?? stored;
            }
        }
        const result = readAiProvenance(message ?? m.message?.message);
        await m.reply([
            `Provenance AI: ${result.classification}`,
            `Marker: ${result.markers.join(', ') || 'tidak ada'}${result.labelAi ? ', labelAi' : ''}`,
            `Bot: ${result.botName ?? '-'}${result.creatorName ? ` (oleh ${result.creatorName})` : ''}, botJid: ${result.botJid ?? '-'}, forward: ${result.isForwarded}`,
            `Proof: ${result.proofCount} (useCase ${result.proofUseCases.join(', ') || '-'}), unifiedData: ${result.hasUnifiedData}`,
            result.note,
        ].join('\n'));
    },
};
