/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { fetchNctSalt } from '../../lib/nct-salt.js';

export default {
    name: 'nctsalt',
    aliases: ['nct'],
    description: 'Observasi record NCT salt di syncd regular_high, metadata saja tanpa apply dan tanpa menampilkan salt (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 30000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     */
    async run(m, runtime) {
        try {
            const result = await fetchNctSalt(runtime.suki);
            if (result.absent) {
                await m.reply(`Record nct_salt_sync tidak ada di syncd regular_high (${result.recordsScanned} record dipindai). NCT salt belum tersync ke companion, atau akun belum memilikinya.`);
                return;
            }
            if (result.operation === 'remove') {
                await m.reply(`Record nct_salt_sync terakhir adalah remove (timestamp ${result.timestamp || '-'}), jadi NCT salt sedang tidak terpasang. ${result.nctRecords} record NCT dari ${result.recordsScanned} record dipindai.`);
                return;
            }
            if (result.malformed) {
                await m.reply(`Record nct_salt_sync malformed menurut aturan WA Web: ${result.malformed}.`);
                return;
            }
            await m.reply([
                'NCT salt (syncd regular_high, read-only, tidak di-apply):',
                `- record: set, timestamp ${result.timestamp || '-'}`,
                `- salt: ${result.saltBytes} byte, fingerprint ${result.fingerprint}`,
                `- dipindai: ${result.nctRecords} record NCT dari ${result.recordsScanned} record`,
                'Nilai salt tidak ditampilkan, tidak dicatat, dan tidak disimpan.',
            ].join('\n'));
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal membaca NCT salt${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
    },
};
