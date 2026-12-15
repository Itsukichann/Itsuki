/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { BotError } from '../../lib/errors.js';
import { buildListContent, parseListSpec } from '../../core/interactive.js';

/**
 * Send a free-form list message. Row ids are bare command names
 * when a tap should run a command; any other id is ignored by
 * the router when tapped.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {string} opts.prefix - The prefix the sender used.
 * @param {string} opts.text - Text after the command name.
 */
export default {
    name: 'list',
    aliases: [],
    description: 'Kirim pesan list interaktif.',
    category: 'interactive',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    async run(m, { prefix, text }) {
        const usage = `Contoh: ${prefix}list Pilih satu | Buka list | Umum ; Ping:ping ; Menu:menu | Owner ; Diagnostik:diag\nId baris berisi nama perintah tanpa prefix supaya ketukan menjalankannya; id lain diabaikan.`;
        let content;
        try {
            content = buildListContent(parseListSpec(text));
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
