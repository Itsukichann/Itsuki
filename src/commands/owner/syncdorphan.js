/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    clearSyncdOrphans,
    listSyncdOrphans,
    recordSyncdOrphan,
} from '../../lib/syncd-orphan-replay-observe.js';

export default {
    name: 'syncdorphan',
    aliases: ['syncdorphans'],
    description: 'Observasi mutasi syncd yatim + kelayakan replay (tidak di-apply): .syncdorphan [mock|clear] (owner saja).',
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
        const action = String(runtime?.args?.[0] ?? '').toLowerCase();
        if (action === 'mock') {
            recordSyncdOrphan(runtime.store, {
                collection: 'mock', indexFingerprint: 'mock-index', keyId: 'mock-key', reason: 'missing-key',
            });
            await m.reply('Entri mock dicatat di ledger observasi (collection mock). Lihat .syncdorphan, hapus dengan .syncdorphan clear.');
            return;
        }
        if (action === 'clear') {
            await m.reply(`Ledger observasi syncd orphan dibersihkan: ${clearSyncdOrphans(runtime.store)} entri. State syncd tidak disentuh.`);
            return;
        }
        const orphans = listSyncdOrphans(runtime.store);
        if (!orphans.length) {
            await m.reply('Belum ada mutasi syncd yatim teramati. Ledger terisi saat hook syncd mencatat record yang tidak terdekode; tidak ada yang di-replay otomatis.');
            return;
        }
        const lines = [`Mutasi syncd yatim teramati: ${orphans.length} (observasi saja, tidak di-apply)`];
        for (const entry of orphans.slice(0, 15)) {
            lines.push(`- ${entry.collection} [${entry.indexFingerprint}] ${entry.reason}, terlihat ${entry.sightings}x, replay: ${entry.eligibility.eligible ? 'layak' : entry.eligibility.reason}`);
        }
        await m.reply(lines.join('\n'));
    },
};
