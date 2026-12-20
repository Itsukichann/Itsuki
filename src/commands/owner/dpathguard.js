/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { directPathMarkerSelfTest } from '../../lib/direct-path-marker-guard.js';

export default {
    name: 'dpathguard',
    aliases: ['directpath'],
    description: 'Self-test guard marker placeholder directPath 0_0_0_.enc, termasuk bentuk percent-encoded (owner saja).',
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
            const r = directPathMarkerSelfTest();
            await m.reply([
                'Self-test guard marker directPath (mock lokal):',
                `- marker polos diblokir: ${r.plainBlocked}`,
                `- marker percent-encoded diblokir: ${r.encodedBlocked}`,
                `- marker di artworkDirectPath diblokir: ${r.artworkBlocked}`,
                `- path bersih diizinkan: ${r.cleanAllowed}, body kosong diizinkan: ${r.emptyAllowed}`,
                '',
                'Keputusan guard: placeholder berarti upload belum siap, jadi download diblokir dan jalur yang benar adalah re-request, bukan unduh URL mati. Pemasangan guard ke jalur download adalah perubahan core terpisah.',
            ].join('\n'));
        } catch (error) {
            await m.reply(`Self-test guard directPath gagal: ${error?.message ?? error}`);
        }
    },
};
