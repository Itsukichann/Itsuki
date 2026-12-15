/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

export async function runApproval(m, { suki, prefix, args }) {
    const mode = args[0]?.toLowerCase();
    if (mode !== 'on' && mode !== 'off') {
        await m.reply(`Cara pakai: ${prefix}approval on/off`);
        return;
    }
    await suki.groupJoinApprovalMode(m.chat, mode);
    await m.reply(mode === 'on' ? 'Persetujuan gabung aktif.' : 'Persetujuan gabung nonaktif.');
}

export default {
    name: 'approval',
    description: 'Aktifkan atau matikan persetujuan gabung.',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,
    run: runApproval,
};
