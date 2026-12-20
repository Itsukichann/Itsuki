/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { queryBotCrlStatus } from '../../lib/bot-crl-query.js';

function formatMs(ms) {
    return ms ? new Date(ms).toISOString() : 'tidak diketahui';
}

export default {
    name: 'botcrl',
    aliases: ['crlbot'],
    description: 'Query CRL sertifikat bot via MEX: terbaca/tidak, jumlah serial dicabut, dan kesegaran nextUpdate (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, runtime) {
        try {
            const reports = await queryBotCrlStatus(runtime.suki);
            const lines = ['CRL bot via MEX:'];
            for (const report of reports) {
                if (!report.readable) {
                    lines.push(`- ${report.crlName}: tidak terbaca (${report.error})`);
                } else {
                    lines.push(`- ${report.crlName}: ${report.verdict === 'fresh' ? 'segar' : 'KEDALUWARSA'}, ${report.revokedCount} serial dicabut, terbit ${formatMs(report.thisUpdateMs)}, berlaku s.d. ${formatMs(report.nextUpdateMs)}`);
                }
            }
            lines.push('CRL tidak terbaca/kedaluwarsa tidak pernah dilaporkan sebagai bersih.');
            await m.reply(lines.join('\n'));
        } catch (error) {
            await m.reply(`Query CRL bot gagal: ${error?.message ?? error}`);
        }
    },
};
