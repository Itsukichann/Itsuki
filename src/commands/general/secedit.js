/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { botCreatedParent, parentSecret } from '../../lib/addon-send.js';
import { sendSecretEdit } from '../../lib/encrypted-addons.js';

export default {
    name: 'secedit',
    aliases: ['editrahasia'],
    description: 'Edit a message the bot created through the secret-encrypted message edit',
    category: 'general',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} runtime.store - Message store.
     * @param {string} [runtime.text] - Replacement text.
     */
    async run(m, runtime) {
        const text = (runtime?.text ?? '').trim();
        if (!m.quoted || !text) {
            await m.reply('Reply pesan bot lalu ketik .secedit <teks baru>.');
            return;
        }
        if (!botCreatedParent(runtime.suki, runtime.store, m.quoted)) {
            await m.reply('Pesan hanya bisa diedit pembuatnya, jadi hanya pesan buatan bot.');
            return;
        }
        const resolved = parentSecret(runtime.store, m.quoted.key);
        if (!resolved) {
            await m.reply('Pesan itu tidak ada di store atau tidak punya message secret, jadi edit terenkripsi tidak bisa dibuat.');
            return;
        }
        await sendSecretEdit(runtime.suki, m.chat, m.quoted, resolved.secret, resolved.parent, text);
        await m.reply('Edit terenkripsi dikirim. WhatsApp hanya menerima edit dalam jendela editnya, jadi pesan lama mungkin tidak berubah.');
    },
};
