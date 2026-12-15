/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { sendEvent } from '../../lib/send-event.js';

/**
 * Create a WhatsApp event. Format:
 * `.event Judul | Deskripsi | 2026-12-20 19:00`, time in WIB.
 * Responses to the event are re-emitted as ordinary messages.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {string} [opts.text] - Everything after the command.
 * @param {string} [opts.prefix] - Command prefix for the usage line.
 */
export default {
    name: 'event',
    aliases: [],
    description: 'Buat event WhatsApp yang responsnya terdeteksi bot.',
    category: 'general',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, { text = '', prefix = '.' } = {}) {
        const parts = text.split('|').map((part) => part.trim()).filter(Boolean);
        const [name, description, when] = parts;
        const match = when?.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
        if (!name || !match) {
            await m.reply(`Cara pakai: ${prefix}event Judul | Deskripsi | 2026-12-20 19:00`);
            return;
        }
        const [, year, month, day, hour, minute] = match.map(Number);
        const startDate = new Date(Date.UTC(year, month - 1, day, hour - 7, minute));
        await sendEvent({
            send: (content) => m.reply(content),
            name,
            description: description || undefined,
            startDate,
        });
    },
};
