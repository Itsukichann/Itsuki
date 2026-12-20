/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { parentSecret } from '../../lib/addon-send.js';
import { sendEncCommentChecked } from '../../lib/enc-comment-send.js';

export default {
    name: 'enccomment',
    aliases: ['commentchecked'],
    description: 'Kirim komentar terenkripsi dengan preflight round-trip lokal sebelum relay; gagal preflight berarti tidak ada yang dikirim (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const text = (runtime?.text ?? '').trim();
        const parentKey = m.commentParentKey ?? m.quoted?.key;
        if (!parentKey || !text) {
            await m.reply('Reply pesan induknya lalu ketik .enccomment <teks>.');
            return;
        }
        const resolved = parentSecret(runtime.store, parentKey);
        if (!resolved) {
            await m.reply('Pesan induk tidak ada di store atau tidak punya message secret, komentar tidak dikirim.');
            return;
        }
        try {
            await sendEncCommentChecked(runtime.suki, m.chat, parentKey, resolved.secret, text, {
                store: runtime.store,
                quotedSender: m.quoted?.sender,
            });
            await m.reply('Komentar terenkripsi terkirim (preflight round-trip ok).');
        } catch (error) {
            await m.reply(`Komentar tidak dikirim: ${error?.message ?? error}`);
        }
    },
};
