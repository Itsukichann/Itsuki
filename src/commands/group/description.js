/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

export async function runDescription(m, { suki, args }) {
    const text = args.join(' ').trim();
    await suki.groupUpdateDescription(m.chat, text === '' ? undefined : text);
    await m.reply(text === '' ? 'Deskripsi grup dihapus.' : 'Deskripsi grup diubah.');
}

export default {
    name: 'description',
    description: 'Ubah deskripsi grup, tanpa teks berarti hapus.',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,
    run: runDescription,
};
