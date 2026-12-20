/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { computeSecurityCode, formatSecurityCode } from '../../lib/security-code.js';

export default {
    name: 'seccode',
    aliases: ['securitycode', 'safetynumber'],
    description: 'Tampilkan kode keamanan (security code) dengan kontak: .seccode <nomor>, mention, balas pesan kontak, atau di DM kontak (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {string[]} [runtime.args] - Words after the command.
     * @param {string} [runtime.prefix] - Command prefix for the usage text.
     */
    async run(m, runtime) {
        const { suki } = runtime;
        const prefix = runtime?.prefix ?? '.';
        const digits = String(runtime?.args?.[0] ?? '').replace(/^\+/, '').replace(/[\s-]/g, '');
        let target;
        if (/^\d{5,15}$/.test(digits)) {
            target = `${digits}@s.whatsapp.net`;
        } else if (m.mentions?.[0]) {
            target = m.mentions[0];
        } else if (m.quoted?.key?.participant || m.quoted?.sender) {
            target = m.quoted.key.participant ?? m.quoted.sender;
        } else if (!m.isGroup && m.chat.endsWith('@s.whatsapp.net')) {
            target = m.chat;
        }
        if (!target) {
            await m.reply(`Pakai ${prefix}seccode <nomor>, mention kontaknya, balas pesan kontak dengan ${prefix}seccode, atau jalankan di DM kontak.`);
            return;
        }
        try {
            const result = await computeSecurityCode(suki, target);
            const lines = ['Kode keamanan dengan kontak itu:'];
            if (result.v3) {
                lines.push('', formatSecurityCode(result.v3));
            }
            if (result.v4 && result.v4 !== result.v3) {
                lines.push('', 'Kode bentuk LID (V4):', formatSecurityCode(result.v4));
            }
            lines.push(
                '',
                `Device kontak: ${result.remoteDevices}, device akun ini: ${result.localDevices}.`,
                'Cocokkan dengan layar enkripsi di HP kontak itu; sama berarti tidak ada yang menyadap di tengah.',
            );
            await m.reply(lines.join('\n'));
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal menghitung kode keamanan${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
    },
};
