/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { findPoll, parentSecret, sendPollVote } from '../../lib/addon-send.js';

export default {
    name: 'pollvote',
    aliases: ['vote'],
    description: 'Vote a poll as the bot by replying to it',
    category: 'general',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    async run(m, runtime) {
        const text = (runtime?.text ?? '').trim();
        if (!m.quoted || !text) {
            await m.reply('Reply poll-nya lalu ketik .pollvote <nama opsi atau nomor>, pisah koma untuk banyak. .pollvote - untuk batal vote.');
            return;
        }
        const resolved = parentSecret(runtime.store, m.quoted.key);
        const found = resolved && findPoll(resolved.parent);
        if (!resolved || !found) {
            await m.reply('Poll itu tidak ada di store atau tidak punya message secret.');
            return;
        }
        const labels = (found.poll.options ?? []).map((option) => option.optionName);
        const picks = text === '-' ? [] : text.split(',').map((part) => part.trim()).filter(Boolean)
            .map((part) => (/^\d+$/.test(part) ? labels[Number(part) - 1] : labels.find((label) => label?.toLowerCase() === part.toLowerCase()) ?? part));
        await sendPollVote(runtime.suki, m.chat, m.quoted.key, resolved.secret, picks);
        await m.reply(picks.length ? `Vote dikirim: ${picks.join(', ')}` : 'Vote dibatalkan.');
    },
};
