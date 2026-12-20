/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { mmsDeleteSelfTest } from '../../lib/mms-delete-history-blob.js';

export default {
    name: 'mmsdelmock',
    aliases: ['mmsdelete'],
    description: 'Descriptor mock MMS DELETE history blob: bentuk request ter-redaksi, tanpa eksekusi live (owner saja).',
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
            const r = mmsDeleteSelfTest();
            await m.reply([
                'Mock MMS DELETE history blob (dry-run):',
                `- ${r.plan.method} ${r.plan.mediaType}, handle ${r.plan.handlePrefix}… (${r.plan.handleLength} char), directPath ${r.plan.directPathRedacted}`,
                `- header: ${r.plan.headerNames.join(', ')} (nilai auth tidak disertakan)`,
                `- tipe non-history ditolak: ${r.nonHistoryRefused}, handle buruk ditolak: ${r.badHandleRefused}, eksekusi live ditolak: ${r.executeRefused}`,
                '',
                'Batas jujur: mock saja. Tidak ada request jaringan dan tidak ada blob yang dihapus; jalur live memang tidak ada di modul ini.',
            ].join('\n'));
        } catch (error) {
            await m.reply(`Mock MMS delete gagal: ${error?.message ?? error}`);
        }
    },
};
