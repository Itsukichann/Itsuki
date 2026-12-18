/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { botCreatedParent, parentSecret, sendPollEdit } from '../../lib/addon-send.js';

export default {
    name: 'polledit',
    aliases: ['editpoll'],
    description: 'Edit a poll the bot created by replying to it',
    category: 'general',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    async run(m, runtime) {
        const text = (runtime?.text ?? '').trim();
        if (!m.quoted || !text) {
            await m.reply('Reply poll bot lalu ketik .polledit Nama baru | Opsi1 | Opsi2. Bagian yang kosong tidak diubah.');
            return;
        }
        if (!botCreatedParent(runtime.suki, runtime.store, m.quoted)) {
            await m.reply('Poll hanya bisa diedit pembuatnya, jadi hanya poll buatan bot.');
            return;
        }
        const resolved = parentSecret(runtime.store, m.quoted.key);
        if (!resolved) {
            await m.reply('Poll itu tidak ada di store atau tidak punya message secret.');
            return;
        }
        const parts = text.split('|').map((part) => part.trim());
        const [name, ...options] = parts;
        await sendPollEdit(runtime.suki, m.chat, m.quoted.key, resolved.secret, resolved.parent, {
            name: name || undefined,
            options: options.filter(Boolean).length ? options.filter(Boolean) : undefined,
        });
        await m.reply('Edit poll dikirim.');
    },
};
