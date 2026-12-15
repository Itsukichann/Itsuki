/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Reply with pong and the message-age latency: the time between
 * the message's WhatsApp timestamp and the reply, in
 * milliseconds. It measures how old the message was when
 * answered, not a network round trip.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 */
export default {
    name: 'ping',
    aliases: [],
    description: 'Balas pong dan latensi.',
    category: 'general',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    async run(m) {
        const latencyMs = Math.max(0, Date.now() - m.timestamp * 1000);
        await m.reply(`Pong! Latensi: ${latencyMs} ms.`);
    },
};
