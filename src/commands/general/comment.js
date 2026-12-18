/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { parentSecret, sendEncComment } from '../../lib/addon-send.js';

export default {
    name: 'comment',
    aliases: ['komentar'],
    description: 'Comment in a community reply thread through the encrypted comment addon',
    category: 'general',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    async run(m, runtime) {
        const text = (runtime?.text ?? '').trim();
        const parentKey = m.commentParentKey ?? m.quoted?.key;
        if (!parentKey || !text) {
            await m.reply('Ketik .comment <teks> di dalam thread balasan komunitas, bukan reply quote.');
            return;
        }
        const resolved = parentSecret(runtime.store, parentKey);
        if (!resolved) {
            await m.reply('Pesan itu tidak ada di store atau tidak punya message secret, jadi komentar tidak bisa dibuat.');
            return;
        }
        await sendEncComment(runtime.suki, m.chat, parentKey, resolved.secret, text, { store: runtime.store, quotedSender: m.quoted?.sender });
        await m.reply('Komentar dikirim.');
    },
};
