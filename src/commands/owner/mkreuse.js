/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { mediaKeyReuseSelfTest } from '../../lib/media-key-reuse-window.js';

export default {
    name: 'mkreuse',
    aliases: ['mediakeyreuse'],
    description: 'Audit mock jendela reuse media key: umur dihitung dari mediaKeyTimestamp terawal, bukan timestamp pesan (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     */
    async run(m) {
        try {
            const r = mediaKeyReuseSelfTest();
            const lines = [`Audit mock reuse media key (jendela contoh ${r.windowDays} hari):`];
            for (const row of r.results) {
                lines.push(`- ${row.fingerprintPrefix}… pakai ${row.uses}x, umur terkoreksi ${Math.round(row.ageSeconds / 86400)} hari, verdict ${row.verdict}${row.correctionMatters ? ' (koreksi anchor mengubah verdict)' : ''}`);
            }
            lines.push(`- input bukan fingerprint ditolak: ${r.rawKeyRejected}`);
            lines.push('', 'Batas jujur: data mock dan fingerprint saja. Tidak ada media key nyata yang dibaca dari store, dan panjang jendela adalah parameter, bukan konstanta WA yang diklaim.');
            await m.reply(lines.join('\n'));
        } catch (error) {
            await m.reply(`Audit reuse media key gagal: ${error?.message ?? error}`);
        }
    },
};
