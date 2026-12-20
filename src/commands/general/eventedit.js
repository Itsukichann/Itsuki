/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { botCreatedParent, parentSecret } from '../../lib/addon-send.js';
import {
    applyEventEditToStored,
    parseEventEditText,
    sendCreatorEventEdit,
} from '../../lib/event-edit.js';
import { creatorTargetKey } from '../../lib/secret-edit-send.js';

export default {
    name: 'eventedit',
    aliases: ['editevent'],
    description: 'Edit an event the bot created by replying to it: .eventedit Nama baru | Deskripsi baru, .eventedit | Deskripsi baru, .eventedit Nama baru | - to clear the description, .eventedit batal to cancel, .eventedit aktif to un-cancel.',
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
     * @param {string} [runtime.text] - Edit text, see parseEventEditText.
     */
    async run(m, runtime) {
        let edit;
        try {
            edit = parseEventEditText(runtime?.text ?? '');
        } catch (error) {
            await m.reply(error.message);
            return;
        }
        if (!m.quoted) {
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
        try {
            const sent = await sendCreatorEventEdit(
                runtime.suki,
                m.chat,
                m.quoted.key,
                resolved.secret,
                resolved.parent,
                edit,
            );
            applyEventEditToStored(
                runtime.store,
                creatorTargetKey(m.quoted.key, m.chat),
                resolved.parent,
                sent.eventMessage,
                m.timestamp,
            );
            await m.reply('Edit event dikirim. WhatsApp hanya menerima edit dalam jendela editnya, jadi event lama mungkin tidak berubah.');
        } catch (error) {
            await m.reply(`Edit event gagal: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        }
    },
};
