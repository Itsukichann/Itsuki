/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

export async function runSubject(m, { suki, prefix, args }) {
    const text = args.join(' ').trim();
    if (text === '') {
        await m.reply(`Cara pakai: ${prefix}subject <nama baru>`);
        return;
    }
    await suki.groupUpdateSubject(m.chat, text);
    await m.reply('Nama grup diubah.');
}

export default {
    name: 'subject',
    description: 'Ubah nama grup.',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,
    run: runSubject,
};
