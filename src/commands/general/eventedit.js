/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { botCreatedParent, parentSecret, sendEventEdit } from '../../lib/addon-send.js';

export default {
    name: 'eventedit',
    aliases: ['editevent'],
    description: 'Edit an event the bot created by replying to it',
    category: 'general',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    async run(m, runtime) {
        const text = (runtime?.text ?? '').trim();
        if (!m.quoted || !text) {
            await m.reply('Reply event bot lalu ketik .eventedit Nama baru | Deskripsi baru, atau .eventedit batal.');
            return;
        }
        if (!botCreatedParent(runtime.suki, runtime.store, m.quoted)) {
            await m.reply('Event hanya bisa diedit pembuatnya, jadi hanya event buatan bot.');
            return;
        }
        const resolved = parentSecret(runtime.store, m.quoted.key);
        if (!resolved) {
            await m.reply('Event itu tidak ada di store atau tidak punya message secret.');
            return;
        }
        const edit = text.toLowerCase() === 'batal'
            ? { isCanceled: true }
            : (() => {
                const [name, description] = text.split('|').map((part) => part.trim());
                return { name: name || undefined, description: description || undefined };
            })();
        await sendEventEdit(runtime.suki, m.chat, m.quoted.key, resolved.secret, resolved.parent, edit);
        await m.reply('Edit event dikirim.');
    },
};
