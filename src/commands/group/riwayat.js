/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

export default {
    name: 'riwayat',
    aliases: [],
    description: 'Kirim riwayat grup yang tersimpan ke anggota yang di-mention.',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,

    async run(m, { suki, store, prefix }) {
        if (m.mentions.length === 0) {
            await m.reply(`Cara pakai: ${prefix}riwayat @anggota`);
            return;
        }
        const messages = store.listMessages(m.chat);
        if (messages.length === 0) {
            await m.reply('Belum ada riwayat pesan tersimpan di grup ini.');
            return;
        }
        const result = await suki.sendGroupHistory(m.chat, m.mentions, messages);
        await m.reply(`Riwayat terkirim: ${result.sharedMessageKeys.length} pesan untuk ${m.mentions.length} penerima.`);
    },
};
