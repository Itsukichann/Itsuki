/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { parentSecret } from '../../lib/addon-send.js';
import { isAnnouncementGroup, sendEncReaction } from '../../lib/encrypted-addons.js';

export default {
    name: 'encreact',
    aliases: ['reaksienc'],
    description: 'Send an encrypted reaction in a community announcement group by replying to a message',
    category: 'general',
    owner: true,
    admin: false,
    groupOnly: true,
    cooldown: 3000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} runtime.store - Message store.
     * @param {string} [runtime.text] - Emoji, or - to remove.
     */
    async run(m, runtime) {
        const emoji = (runtime?.text ?? '').trim();
        if (!m.quoted || !emoji) {
            await m.reply('Reply pesannya lalu ketik .encreact <emoji>, atau .encreact - untuk menghapus reaksi. Khusus grup pengumuman komunitas.');
            return;
        }
        if (emoji !== '-' && [...emoji].length > 8) {
            await m.reply('Itu kepanjangan untuk reaksi, kirim satu emoji saja.');
            return;
        }
        const announcement = await isAnnouncementGroup(runtime.suki, m.chat);
        if (announcement === false) {
            await m.reply('Grup ini bukan grup pengumuman komunitas, jadi WhatsApp memakai reaksi biasa di sini, bukan reaksi terenkripsi. Perintah dibatalkan.');
            return;
        }
        const resolved = parentSecret(runtime.store, m.quoted.key);
        if (!resolved) {
            await m.reply('Pesan itu tidak ada di store atau tidak punya message secret, jadi reaksi terenkripsi tidak bisa dibuat.');
            return;
        }
        await sendEncReaction(
            runtime.suki,
            m.chat,
            m.quoted,
            resolved.secret,
            emoji === '-' ? '' : emoji,
            runtime.store,
        );
        await m.reply(announcement === undefined
            ? 'Reaksi terenkripsi dikirim, tapi status grup pengumuman tidak bisa dipastikan (metadata grup gagal dibaca), jadi belum tentu tampil.'
            : 'Reaksi terenkripsi dikirim.');
    },
};
