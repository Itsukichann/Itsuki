/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

export async function runAnnounce(m, { suki, prefix, args }) {
    const mode = args[0]?.toLowerCase();
    if (mode !== 'on' && mode !== 'off') {
        await m.reply(`Cara pakai: ${prefix}announce on/off`);
        return;
    }
    await suki.groupSettingUpdate(m.chat, mode === 'on' ? 'announcement' : 'not_announcement');
    await m.reply(mode === 'on' ? 'Mode pengumuman aktif.' : 'Mode pengumuman nonaktif.');
}

export default {
    name: 'announce',
    description: 'Aktifkan atau matikan mode pengumuman (hanya admin yang boleh kirim pesan).',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,
    run: runAnnounce,
};
