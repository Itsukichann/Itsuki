/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { observeShareOwnPn } from '../../lib/share-own-pn-observe.js';

export default {
    name: 'shareownpn',
    aliases: ['sharepn'],
    description: 'Observasi mutasi syncd shareOwnPn di collection regular, capture-only tanpa apply (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 30000,
    async run(m, runtime) {
        const report = await observeShareOwnPn(runtime.suki);
        const lines = ['shareOwnPn syncd (regular, capture-only, tidak di-apply):'];
        if (report.absent) {
            lines.push('- tidak ada respons collection');
        } else if (report.error && !report.decodedMutations) {
            lines.push(`- gagal decode: ${report.error}${report.missingKey ? ' (kunci app-state hilang; .syncdkey)' : ''}`);
        } else {
            lines.push(`- mutasi shareOwnPn: ${report.total} dari ${report.decodedMutations} terdekode`);
            lines.push(`- grant LID valid: ${report.grants.length}, malformed: ${report.malformed}, operasi tidak didukung: ${report.unsupportedOperation}, operasi patch tidak teramati: ${report.operationUnobservable}`);
            if (report.newestTimestamp) {
                lines.push(`- timestamp terbaru: ${new Date(report.newestTimestamp * 1000).toISOString()}`);
            }
            for (const lid of report.grants.slice(0, 10)) {
                lines.push(`- grant ke ${lid}`);
            }
            if (!report.total) {
                lines.push('Akun ini tidak membawa grant shareOwnPn di snapshot/patch yang terambil.');
            }
        }
        lines.push('Metadata LID tidak ditulis dan nomor tidak dibagikan ke siapa pun.');
        await m.reply(lines.join('\n'));
    },
};
