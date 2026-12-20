/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { atRestDbSelfTest } from '../../lib/at-rest-db-hkdf.js';

export default {
    name: 'atrestdb',
    aliases: ['dbhkdf'],
    description: 'Self-test mock HKDF at-rest DB: derivasi key per tabel/kolom dan seal/open AES-GCM lokal (owner saja).',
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
            const r = atRestDbSelfTest();
            await m.reply([
                'Self-test at-rest DB HKDF (mock lokal):',
                `- seal/open roundtrip ${r.roundtripOk ? 'ok' : 'GAGAL'}, ciphertext ${r.sealedBytes} byte`,
                `- salah tabel ditolak: ${r.wrongTableRejected}, salah kolom: ${r.wrongColumnRejected}, salah row: ${r.wrongRowRejected}, salah master key: ${r.wrongMasterRejected}`,
                `- key antar kolom terpisah: ${r.columnKeysSeparated}`,
                '',
                'Batas jujur: mock saja dengan master key sekali pakai. Tidak ada database nyata yang dibuka, dibaca, atau ditulis.',
            ].join('\n'));
        } catch (error) {
            await m.reply(`Self-test at-rest DB gagal: ${error?.message ?? error}`);
        }
    },
};
