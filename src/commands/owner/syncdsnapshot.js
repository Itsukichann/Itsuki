/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    SYNCD_COLLECTIONS,
    requestSyncdSnapshot,
} from '../../lib/syncd-snapshot-recovery.js';

export default {
    name: 'syncdsnapshot',
    aliases: ['snapshotrecovery'],
    description: 'Minta snapshot app-state satu collection ke HP (fatal recovery), metadata saja tanpa apply: .syncdsnapshot [collection] (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 30000,
    async run(m, runtime) {
        const collection = String(runtime?.args?.[0] ?? 'regular_high').toLowerCase();
        if (!SYNCD_COLLECTIONS.includes(collection)) {
            await m.reply(`Collection tidak dikenal. Pilihan: ${SYNCD_COLLECTIONS.join(', ')}.`);
            return;
        }
        if (collection === 'critical_block') {
            await m.reply('WA Web tidak pernah meminta snapshot critical_block; collection itu dikecualikan dari fatal recovery.');
            return;
        }
        await m.reply(`Request snapshot ${collection} terkirim ke HP, menunggu respons (maks 60 detik)...`);
        const result = await requestSyncdSnapshot(runtime.suki, collection);
        if (result.timeout) {
            await m.reply(`Tidak ada respons snapshot ${collection} dalam 60 detik. HP offline, atau primary tidak mendukung snapshot recovery.`);
            return;
        }
        if (result.error) {
            await m.reply(`Respons snapshot ${collection} gagal dibaca: ${result.error}`);
            return;
        }
        await m.reply([
            `Snapshot ${collection} diterima dari HP (metadata saja, tidak di-apply):`,
            `- collection terbaca: ${result.collectionName ?? '-'}`,
            `- versi: ${result.version ?? '-'}`,
            `- mutation records: ${result.mutationRecords} (keyId berbeda: ${result.distinctKeyIds})`,
            `- ltHash: ${result.collectionLthashBytes} byte`,
            `- ukuran: ${result.snapshotBytes} byte${result.isCompressed ? ` (gzip ${result.compressedBytes} byte)` : ''}`,
        ].join('\n'));
    },
};
