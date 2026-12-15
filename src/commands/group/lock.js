/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

export async function runLock(m, { suki, prefix, args }) {
    const mode = args[0]?.toLowerCase();
    if (mode !== 'on' && mode !== 'off') {
        await m.reply(`Cara pakai: ${prefix}lock on/off`);
        return;
    }
    await suki.groupSettingUpdate(m.chat, mode === 'on' ? 'locked' : 'unlocked');
    await m.reply(mode === 'on' ? 'Grup dikunci.' : 'Grup dibuka.');
}

export default {
    name: 'lock',
    description: 'Kunci atau buka pengaturan info grup (hanya admin).',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,
    run: runLock,
};
