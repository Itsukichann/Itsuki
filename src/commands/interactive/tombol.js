/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { BotError } from '../../lib/errors.js';
import { buildButtonsContent, parseButtonsSpec } from '../../core/interactive.js';

/**
 * Send a free-form reply-buttons message. Button ids are bare
 * command names when a tap should run a command; any other id
 * is ignored by the router when tapped.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {string} opts.prefix - The prefix the sender used.
 * @param {string} opts.text - Text after the command name.
 */
export default {
    name: 'tombol',
    aliases: [],
    description: 'Kirim pesan dengan tombol balasan.',
    category: 'interactive',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    async run(m, { prefix, text }) {
        const usage = `Contoh: ${prefix}tombol Pilih satu | Ya:ping | Tidak:menu\nId tombol berisi nama perintah tanpa prefix supaya ketukan menjalankannya; id lain diabaikan.`;
        let content;
        try {
            content = buildButtonsContent(parseButtonsSpec(text));
        } catch (error) {
            if (error instanceof BotError) {
                await m.reply(`${error.message}\n${usage}`);
                return;
            }
            throw error;
        }
        await m.replyInteractive(content);
    },
};
