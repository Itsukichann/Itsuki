/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    classifyViewOnceLifecycle,
    viewOnceLifecycleMockSelfTest,
} from '../../lib/viewonce-lifecycle.js';

export default {
    name: 'volife',
    aliases: ['viewoncelife', 'volifecycle'],
    description: 'Klasifikasi lifecycle view-once pada pesan yang di-reply dari payload tersimpan, tanpa membuka media: .volife [mock] (owner saja).',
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
            const result = viewOnceLifecycleMockSelfTest();
            await m.reply([`Self-test lifecycle view-once: ${result.ok ? 'lulus' : 'GAGAL'}`, ...result.checks.map((check) => `- ${check}`)].join('\n'));
            return;
        }
        let message = m.quoted?.message;
        if (m.quoted?.key?.id && runtime?.store?.getMessage) {
            const stored = runtime.store.getMessage(m.quoted.key);
            if (stored) {
                message = stored?.message ?? stored;
            }
        }
        const result = classifyViewOnceLifecycle(message ?? m.message?.message);
        await m.reply([
            `Lifecycle view-once: ${result.stage}`,
            `Wrapper: ${result.wrapper ?? '-'}, media: ${result.mediaKind ?? '-'}, flag viewOnce: ${result.viewOnceFlag}`,
            `Ephemeral wrapper: ${result.ephemeralWrapper}, expiration: ${result.expirationSeconds ?? '-'} detik`,
            `Dibuka: ${result.opened}, kedaluwarsa: ${result.expired}. ${result.note}`,
        ].join('\n'));
    },
};
