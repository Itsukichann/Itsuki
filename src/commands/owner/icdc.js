/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { computeIcdc } from '../../lib/icdc.js';

/**
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} runtime - Command runtime.
 * @returns {string | undefined} Target user JID.
 */
function resolveTarget(m, runtime) {
    const digits = String(runtime?.args?.[0] ?? '').replace(/^\+/, '').replace(/[\s-]/g, '');
    if (/^\d{5,15}$/.test(digits)) {
        return `${digits}@s.whatsapp.net`;
    }
    if (m.mentions?.[0]) {
        return m.mentions[0];
    }
    if (m.quoted?.key?.participant || m.quoted?.sender) {
        return m.quoted.key.participant ?? m.quoted.sender;
    }
    if (!m.isGroup && m.chat.endsWith('@s.whatsapp.net')) {
        return m.chat;
    }
    return undefined;
}

export default {
    name: 'icdc',
    aliases: ['devicelisthash'],
    description: 'Tampilkan hash dan timestamp ICDC device-list akun ini dan kontak: .icdc <nomor>, mention, balas pesan kontak, atau di DM kontak (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     */
    async run(m, runtime) {
        const target = resolveTarget(m, runtime);
        try {
            const result = await computeIcdc(runtime.suki, target);
            const lines = [
                'ICDC device-list hash:',
                `Akun ini (sender): ${result.senderHash ?? 'tidak ada'} (${result.senderKeys} identity key dari ${result.senderDevices} device)`,
                `senderTimestamp: ${result.senderTimestamp ?? 'tidak ada'}`,
            ];
            if (target) {
                lines.push(`Kontak (recipient): ${result.recipientHash ?? 'tidak ada'} (${result.recipientKeys} identity key dari ${result.recipientDevices} device)`);
                lines.push(`recipientTimestamp: ${result.recipientTimestamp ?? 'tidak ada'}`);
            }
            lines.push('Hash dan timestamp ini ikut di deviceListMetadata pesan DM keluar bot; di grup memang tidak ada, karena pesan grup memakai satu ciphertext sender-key bersama.');
            await m.reply(lines.join('\n'));
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal menghitung ICDC${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
    },
};
