/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { sendPoll } from '../../lib/send-poll.js';

/**
 * Create a poll whose options can hide actions: voting a label
 * runs its action as a message from the voter. Format:
 * `.poll Judul | Text1=.ping | Text2=.menu`; an option without
 * `=aksi` votes as plain text.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {string} [opts.text] - Everything after the command.
 * @param {import('../../store/index.js').StoreHandle} [opts.store] - Store holding the action mapping.
 * @param {string} [opts.prefix] - Command prefix for the usage line.
 */
export default {
    name: 'poll',
    aliases: [],
    description: 'Buat poll yang opsinya bisa menjalankan perintah saat dipilih.',
    category: 'general',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, { text = '', store, prefix = '.' } = {}) {
        const parts = text.split('|').map((part) => part.trim()).filter(Boolean);
        const [name, ...optionParts] = parts;
        const options = optionParts.map((part) => {
            const eq = part.indexOf('=');
            if (eq === -1) {
                return { label: part };
            }
            return {
                label: part.slice(0, eq).trim(),
                action: part.slice(eq + 1).trim(),
            };
        }).filter((option) => option.label);
        if (!name || options.length < 2) {
            await m.reply(`Cara pakai: ${prefix}poll Judul | Text1=${prefix}ping | Text2=${prefix}menu`);
            return;
        }
        await sendPoll({
            send: (content) => m.reply(content),
            store,
            name,
            options,
        });
    },
};
