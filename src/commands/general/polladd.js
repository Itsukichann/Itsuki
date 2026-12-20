/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { appendPollOption, sendPollAddOption } from '../../lib/poll-add-option.js';
import { recordAddedPollOption } from '../../lib/poll-edit.js';

export default {
    name: 'polladd',
    aliases: ['addoption'],
    description: 'Add an option to a poll by replying to it',
    category: 'general',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} runtime.store - Message store.
     * @param {string} [runtime.text] - New option label.
     */
    async run(m, runtime) {
        const optionName = (runtime?.text ?? '').trim();
        if (!m.quoted || !optionName) {
            await m.reply('Reply poll-nya lalu ketik .polladd <opsi baru>.');
            return;
        }
        const pollKey = m.quoted.key;
        const stored = await runtime.store.getMessage(pollKey);
        const secret = stored?.messageContextInfo?.messageSecret;
        if (!secret) {
            await m.reply('Poll itu tidak ada di store atau tidak punya message secret, jadi opsi tidak bisa ditambahkan.');
            return;
        }
        const messageSecret = Buffer.isBuffer(secret) ? secret : Buffer.from(secret, 'base64');
        const originalSender = pollKey.participant ?? m.chat;
        await sendPollAddOption(runtime.suki, m.chat, pollKey, messageSecret, originalSender, optionName);
        appendPollOption(runtime.store, pollKey, optionName, m.timestamp);
        recordAddedPollOption(runtime.store, pollKey, optionName);
        await m.reply(`Opsi "${optionName}" dikirim ke poll.`);
    },
};
