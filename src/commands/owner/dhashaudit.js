/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    listDhashSnapshots,
    recordDhashSnapshot,
} from '../../lib/identity-dhash-audit.js';

export default {
    name: 'dhashaudit',
    aliases: ['dhash'],
    description: 'Audit invalidasi dhash daftar privasi (fingerprint saja): .dhashaudit [mock] (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     */
    async run(m, runtime) {
        if (String(runtime?.args?.[0] ?? '').toLowerCase() === 'mock') {
            const first = recordDhashSnapshot(runtime.store, { category: 'mock', dhash: 'mock-a', userCount: 2 });
            const second = recordDhashSnapshot(runtime.store, { category: 'mock', dhash: 'mock-b', userCount: 2 });
            await m.reply(`Mock dhash: ${first.transition} lalu ${second.transition} (dhash berubah tanpa daftar berubah = invalidasi server). Snapshot mock tersimpan di kategori mock.`);
            return;
        }
        const snapshots = listDhashSnapshots(runtime.store);
        if (!snapshots.length) {
            await m.reply('Belum ada snapshot dhash. Ledger terisi saat hook privacy mencatat dhash tiap daftar dibaca; hanya fingerprint + jumlah user yang disimpan.');
            return;
        }
        const lines = ['Snapshot dhash daftar privasi:'];
        for (const snap of snapshots) {
            const tally = Object.entries(snap.transitions ?? {}).map(([k, v]) => `${k}x${v}`).join(', ');
            lines.push(`- ${snap.category}: [${snap.dhashFingerprint ?? 'tanpa dhash'}] ${snap.userCount} user (${tally})`);
        }
        await m.reply(lines.join('\n'));
    },
};
