/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    archiveSignedPreKey,
    signedPreKeyArchiveStatus,
} from '../../lib/signed-prekey-archive.js';

export default {
    name: 'spkarchive',
    aliases: ['signedprekeyarchive'],
    description: 'Lihat status arsip signed pre-key lama: .spkarchive status (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} [runtime.store] - Bot store.
     * @param {string[]} [runtime.args] - Words after the command.
     * @param {string} [runtime.prefix] - Command prefix for the usage text.
     */
    async run(m, runtime) {
        const prefix = runtime?.prefix ?? '.';
        const action = String(runtime?.args?.[0] ?? 'status').toLowerCase();
        if (action !== 'status') {
            await m.reply(`Pakai ${prefix}spkarchive status.`);
            return;
        }
        const creds = runtime.suki?.authState?.creds;
        archiveSignedPreKey(runtime.store, creds?.signedPreKey);
        const status = signedPreKeyArchiveStatus(runtime.store, creds);
        const lines = [
            'Arsip signed pre-key:',
            `Id saat ini: ${status.currentKeyId ?? 'tidak diketahui'}`,
            `Terarsip: ${status.count} (${status.archivedIds.join(', ') || 'belum ada'})`,
            '',
            'Baileys hanya menyimpan signed pre-key saat ini, jadi pkmsg yang masih memakai id lama gagal setelah rotasi. Arsip ini menyimpan id lama (maksimal 16 terbaru) supaya loadSignedPreKey bisa menjawabnya; yang ditampilkan di sini hanya id dan jumlah, bukan material kunci.',
        ];
        await m.reply(lines.join('\n'));
    },
};
