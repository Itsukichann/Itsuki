/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

export default {
    name: 'moderiwayat',
    aliases: [],
    description: 'Atur siapa yang boleh membagikan riwayat grup.',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,

    async run(m, { suki, text, prefix }) {
        const mode = text.trim().toLowerCase();
        if (mode === 'admin' || mode === 'admin_share') {
            await suki.groupMemberShareHistoryMode(m.chat, 'admin_share');
            await m.reply('Mode berbagi riwayat grup diatur ke admin saja.');
            return;
        }
        if (mode === 'semua' || mode === 'all_member_share') {
            await suki.groupMemberShareHistoryMode(m.chat, 'all_member_share');
            await m.reply('Mode berbagi riwayat grup diatur ke semua anggota.');
            return;
        }
        await m.reply(`Cara pakai: ${prefix}moderiwayat admin|semua`);
    },
};
