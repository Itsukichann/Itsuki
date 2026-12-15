/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { labelNewsletterAi } from '../../lib/newsletter-label-ai.js';

/**
 * Label a forwarded channel message as AI content. Reply to a
 * message forwarded from a channel where the bot is admin.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {object} [opts.suki] - Baileys socket.
 * @param {string} [opts.prefix] - Command prefix for the usage line.
 */
export default {
    name: 'labelai',
    aliases: [],
    description: 'Tandai pesan channel yang diteruskan sebagai konten AI.',
    category: 'general',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, { suki, store, prefix = '.' } = {}) {
        const payloads = [m.quoted?.message];
        if (m.quoted?.key && store) {
            payloads.push(store.getMessage(m.quoted.key));
        }
        const info = payloads
            .flatMap((payload) => Object.values(payload ?? {}))
            .map((part) => part?.contextInfo?.forwardedNewsletterMessageInfo)
            .find(Boolean);
        if (!info?.newsletterJid || info.serverMessageId === undefined) {
            await m.reply(`Cara pakai: balas pesan yang diteruskan dari channel dengan ${prefix}labelai`);
            return;
        }
        const accepted = await labelNewsletterAi(suki, info.newsletterJid, info.serverMessageId);
        await m.reply(accepted
            ? `Pesan ${info.serverMessageId} di channel ${info.newsletterName ?? info.newsletterJid} ditandai sebagai konten AI.`
            : 'Server menolak label AI untuk pesan itu.');
    },
};
