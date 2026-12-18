/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { appState } from '../../lib/app-state.js';

const USAGE = [
    'Penggunaan .appstate (chat ini):',
    '.appstate archive | unarchive',
    '.appstate pin | unpin',
    '.appstate mute <jam> | unmute',
    '.appstate read | unread',
    'Reply pesan lalu .appstate star | unstar',
].join('\n');

export default {
    name: 'appstate',
    aliases: [],
    description: 'Archive, pin, mute, mark read, or star this chat via app-state sync (owner saja)',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} runtime.store - Bot store.
     * @param {string} [runtime.text] - Command text after the command name.
     */
    async run(m, runtime) {
        const [action, arg] = (runtime?.text ?? '').trim().toLowerCase().split(/\s+/);
        const state = appState(runtime.suki, m.chat, runtime.store, m.message);
        try {
            if (action === 'archive' || action === 'unarchive') {
                await state.archive(action === 'archive');
            } else if (action === 'pin' || action === 'unpin') {
                await state.pin(action === 'pin');
            } else if (action === 'mute') {
                const hours = Number(arg);
                if (!Number.isFinite(hours) || hours <= 0) {
                    await m.reply(USAGE);
                    return;
                }
                await state.mute(hours);
            } else if (action === 'unmute') {
                await state.mute(null);
            } else if (action === 'read' || action === 'unread') {
                await state.read(action === 'read');
            } else if (action === 'star' || action === 'unstar') {
                if (!m.quoted?.key?.id) {
                    await m.reply('Reply pesan yang mau dibintangi dulu, Jae.');
                    return;
                }
                await state.star(m.quoted.key, action === 'star');
            } else {
                await m.reply(USAGE);
                return;
            }
        } catch (error) {
            await m.reply(`App-state ${action} gagal: ${error.message}`);
            return;
        }
        await m.reply(`App-state ${action} terkirim untuk chat ini.`);
    },
};
