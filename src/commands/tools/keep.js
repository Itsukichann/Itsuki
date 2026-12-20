/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { botCreatedParent } from '../../lib/addon-send.js';
import { keepEligibility, sendKeepInChat } from '../../lib/keep-in-chat.js';

export default {
    name: 'keep',
    aliases: ['unkeep', 'simpanpesan'],
    description: 'Simpan pesan disappearing untuk semua: balas pesannya dengan .keep, batalkan dengan .unkeep.',
    category: 'tools',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} [runtime.store] - Bot store.
     * @param {string[]} [runtime.args] - Words after the command.
     * @param {string} [runtime.command] - Typed command name.
     * @param {string} [runtime.prefix] - Command prefix for the usage text.
     */
    async run(m, runtime) {
        const { suki, store } = runtime;
        const prefix = runtime?.prefix ?? '.';
        const action = String(runtime?.args?.[0] ?? '').toLowerCase();
        const keep = runtime?.command !== 'unkeep' && action !== 'batal' && action !== 'unkeep';
        if (m.chat.endsWith('@newsletter') || m.chat === 'status@broadcast') {
            await m.reply('Keep-in-chat hanya untuk DM dan grup.');
            return;
        }
        if (!m.quoted?.key?.id) {
            await m.reply(`Balas pesan disappearing dengan ${prefix}keep untuk menyimpannya untuk semua, atau ${prefix}unkeep untuk membatalkannya.`);
            return;
        }
        const stored = store?.listMessages?.(m.chat, 200)
            ?.find((entry) => entry.key?.id === m.quoted.key.id);
        const content = stored?.message
            ?? store?.getMessage(m.quoted.key)
            ?? m.quoted.message;
        const verdict = keepEligibility(content);
        if (!verdict.ok) {
            await m.reply(verdict.reason);
            return;
        }
        const key = {
            remoteJid: m.chat,
            id: m.quoted.key.id,
            fromMe: botCreatedParent(suki, store, m.quoted),
        };
        const participant = stored?.key?.participant ?? m.quoted.key.participant ?? m.quoted.sender;
        if (m.isGroup && participant && !key.fromMe) {
            key.participant = participant;
        }
        try {
            await sendKeepInChat(suki, m.chat, key, keep, store);
            await m.reply(keep
                ? 'Pesan disimpan untuk semua (keep-in-chat); pesan itu tidak ikut terhapus saat timer disappearing habis.'
                : 'Keep dibatalkan; pesan itu kembali ikut timer disappearing. Pengirim asli bisa mengunci keep-nya, dan WhatsApp yang menentukan hasil akhirnya.');
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal ${keep ? 'menyimpan' : 'membatalkan keep'} pesan${code ? ` (kode ${code})` : ''}, coba lagi nanti.`);
        }
    },
};
