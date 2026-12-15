/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

export async function runInvite(m, { suki }) {
    const code = await suki.groupInviteCode(m.chat);
    if (typeof code !== 'string' || code === '') {
        await m.reply('Link undangan tidak tersedia.');
        return;
    }
    await m.reply(`https://chat.whatsapp.com/${code}`);
}

export default {
    name: 'invite',
    description: 'Tampilkan link undangan grup.',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,
    run: runInvite,
};
