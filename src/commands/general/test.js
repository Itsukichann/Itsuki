/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * General test command. Replies once so the sender can verify
 * the bot is responding.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 */
export default {
    name: 'test',
    aliases: [],
    description: 'Tes balasan bot.',
    category: 'general',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    async run(m) {
        await m.reply('Test OK.');
    },
};
