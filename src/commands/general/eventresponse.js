/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { parentSecret, sendEventResponse } from '../../lib/addon-send.js';

const RESPONSES = { going: 1, hadir: 1, ikut: 1, not: 2, tidak: 2, maybe: 3, mungkin: 3 };

export default {
    name: 'eventresponse',
    aliases: ['eventrsvp', 'rsvp'],
    description: 'Respond to an event as the bot by replying to it',
    category: 'general',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    async run(m, runtime) {
        const word = (runtime?.text ?? '').trim().toLowerCase().split(/\s+/)[0];
        const response = RESPONSES[word];
        if (!m.quoted || !response) {
            await m.reply('Reply event-nya lalu ketik .eventresponse going|not|maybe.');
            return;
        }
        const resolved = parentSecret(runtime.store, m.quoted.key);
        if (!resolved?.parent?.eventMessage) {
            await m.reply('Event itu tidak ada di store atau tidak punya message secret.');
            return;
        }
        await sendEventResponse(runtime.suki, m.chat, m.quoted.key, resolved.secret, response, { store: runtime.store, quotedSender: m.quoted?.sender });
        await m.reply('Respons event dikirim.');
    },
};
