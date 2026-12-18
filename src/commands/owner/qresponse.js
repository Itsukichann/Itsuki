/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { sendNewsletterQuestionResponse } from '../../lib/newsletter-question.js';

/**
 * Answer a channel question post from a private chat, so the
 * command itself never shows up as a response in the channel.
 * The question post is forwarded into this chat and replied to
 * with the answer; its forwarded newsletter info identifies the
 * channel and the post.
 */
export default {
    name: 'qresponse',
    aliases: ['questionresponse'],
    description: 'Answer a channel question post from private chat',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} [runtime.store] - Store handle.
     * @param {string} [runtime.text] - The answer text.
     * @param {string} [runtime.prefix] - Command prefix for the usage line.
     */
    async run(m, { suki, store, text = '', prefix = '.' } = {}) {
        const usage = `Cara pakai dari chat pribadi:\nteruskan postingan pertanyaan ke sini, balas dengan ${prefix}qresponse <jawaban>`;
        const answer = text.trim();

        const payloads = [m.quoted?.message];
        if (m.quoted?.key && store) {
            payloads.push(store.getMessage(m.quoted.key));
        }
        const forwarded = payloads
            .flatMap((payload) => Object.values(payload ?? {}))
            .map((part) => part?.contextInfo?.forwardedNewsletterMessageInfo)
            .find(Boolean);
        const jid = forwarded?.newsletterJid;
        const serverId = forwarded?.serverMessageId;

        if (!jid || serverId === undefined || !answer) {
            await m.reply(usage);
            return;
        }
        await sendNewsletterQuestionResponse(suki, jid, { id: String(serverId), server_id: serverId }, answer);
        await m.reply('Jawaban pertanyaan channel dikirim.');
    },
};
