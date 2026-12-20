/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { observeUsernameAccountSync } from '../../lib/username-account-sync-observe.js';

export default {
    name: 'usernameobs',
    aliases: ['usernamesync'],
    description: 'Observasi sinyal username account-sync di syncd, keberadaan saja tanpa nilai username/PIN (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 30000,
    async run(m, runtime) {
        const report = await observeUsernameAccountSync(runtime.suki);
        const lines = [
            'Username account-sync syncd (keberadaan saja, nilai tidak dibaca):',
            `- mutasi terdekode: ${report.decodedMutations}, index username: ${report.usernameIndexMutations}`,
            `- sinyal: chatStartMode ${report.signals.chatStartMode}, pin ${report.signals.pin}, username ${report.signals.username}, revoked ${report.signals.revoked}, state ${report.signals.state}`,
        ];
        for (const capture of report.captures) {
            lines.push(`- ${capture.collection}: terdekode ${capture.decoded}${capture.absent ? ', tidak ada respons' : ''}${capture.missingKey ? ', kunci hilang' : ''}${capture.error ? `, error ${capture.error}` : ''}`);
        }
        lines.push(report.anySignal
            ? 'Ada sinyal username account-sync; bentuk action pastinya perlu sampel live untuk handler apply.'
            : 'Tidak ada sinyal username account-sync di collection yang terambil.');
        await m.reply(lines.join('\n'));
    },
};
