/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    classifyOrderEphemeralExemption,
    orderEphemeralMockSelfTest,
} from '../../lib/order-ephemeral-exemption.js';

export default {
    name: 'ordereph',
    aliases: ['orderexempt', 'ephemeralorder'],
    description: 'Klasifikasi mock pengecualian ephemeral untuk pesan order yang di-reply, tanpa mengirim order atau mengubah setting: .ordereph [mock] (owner saja).',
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
            const result = orderEphemeralMockSelfTest();
            await m.reply([`Self-test order ephemeral: ${result.ok ? 'lulus' : 'GAGAL'}`, ...result.checks.map((check) => `- ${check}`)].join('\n'));
            return;
        }
        let message = m.quoted?.message;
        if (m.quoted?.key?.id && runtime?.store?.getMessage) {
            const stored = runtime.store.getMessage(m.quoted.key);
            if (stored) {
                message = stored?.message ?? stored;
            }
        }
        const result = classifyOrderEphemeralExemption(message ?? m.message?.message);
        await m.reply([
            `Order ephemeral (mock): ${result.verdict}`,
            `Bentuk order: ${result.orderShapes.join(', ') || 'tidak ada'}, ephemeral wrapper: ${result.ephemeralWrapper}, expiration: ${result.expirationSeconds ?? '-'} detik`,
            result.note,
        ].join('\n'));
    },
};
