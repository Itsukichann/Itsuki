/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    classifySecureCredential,
    secureCredentialMockSelfTest,
} from '../../lib/bot-secure-credential-flag.js';

export default {
    name: 'credflag',
    aliases: ['securecred', 'credcheck'],
    description: 'Flag bentuk permintaan kredensial aman (password/PIN/OTP) pada pesan yang di-reply, flag saja tanpa mengambil nilai: .credflag [mock] (owner saja).',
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
            const result = secureCredentialMockSelfTest();
            await m.reply([`Self-test flag kredensial: ${result.ok ? 'lulus' : 'GAGAL'}`, ...result.checks.map((check) => `- ${check}`)].join('\n'));
            return;
        }
        let message = m.quoted?.message;
        if (m.quoted?.key?.id && runtime?.store?.getMessage) {
            const stored = runtime.store.getMessage(m.quoted.key);
            if (stored) {
                message = stored?.message ?? stored;
            }
        }
        const result = classifySecureCredential(message ?? m.message?.message);
        await m.reply([
            `Flag kredensial: ${result.flagged ? 'TERFLAG' : 'tidak terflag'} (${result.level})`,
            `Bentuk flow: ${result.flowShapes.join(', ') || 'tidak ada'}`,
            `Kunci sensitif: ${result.secretKeys.join(', ') || 'tidak ada'}, URL terdeteksi: ${result.urlCount} (tidak ditampilkan)`,
            result.action,
        ].join('\n'));
    },
};
