/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { botCreatedParent, parentSecret } from '../../lib/addon-send.js';
import {
    applyPollEditToStored,
    parsePollEditText,
    sendCreatorPollEdit,
} from '../../lib/poll-edit.js';
import { creatorTargetKey } from '../../lib/secret-edit-send.js';

export default {
    name: 'polledit',
    aliases: ['editpoll'],
    description: 'Edit a poll the bot created by replying to it: .polledit Nama baru, .polledit Nama baru | Opsi1 | Opsi2, or .polledit | Opsi1 | Opsi2 for options only. Options added through poll add-option stay on the poll and are not part of the edit payload.',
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
     * @param {string} [runtime.text] - Edit text, see parsePollEditText.
     */
    async run(m, runtime) {
        let edit;
        try {
            edit = parsePollEditText(runtime?.text ?? '');
        } catch (error) {
            await m.reply(error.message);
            return;
        }
        if (!m.quoted) {
            await m.reply('Reply poll bot lalu ketik .polledit Nama baru | Opsi1 | Opsi2.');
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
        try {
            const sent = await sendCreatorPollEdit(
                runtime.suki,
                m.chat,
                m.quoted.key,
                resolved.secret,
                resolved.parent,
                edit,
                { store: runtime.store },
            );
            applyPollEditToStored(
                runtime.store,
                creatorTargetKey(m.quoted.key, m.chat),
                resolved.parent,
                sent,
                m.timestamp,
            );
            const dropped = sent.droppedAddedOptions.length
                ? ` Opsi add-option (${sent.droppedAddedOptions.join(', ')}) tetap nempel di poll dan tidak ikut payload edit.`
                : '';
            await m.reply(`Edit poll dikirim.${dropped} WhatsApp hanya menerima edit dalam jendela editnya, jadi poll lama mungkin tidak berubah.`);
        } catch (error) {
            await m.reply(`Edit poll gagal: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        }
    },
};
