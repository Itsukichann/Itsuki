/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    retryPrekeyMarkingMockSelfTest,
    scanRetryPrekeyReceipts,
    storedPreKeyPresence,
} from '../../lib/retry-prekey-marking-observe.js';

export default {
    name: 'retrypremark',
    aliases: ['retryprekey', 'prekeymark'],
    description: 'Observasi marking prekey pada retry receipt keluar: reuse prekey id dan ambang keys; .retrypremark mock untuk self-test (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        if (String(runtime?.args?.[0] ?? '').toLowerCase() === 'mock') {
            const result = await retryPrekeyMarkingMockSelfTest();
            await m.reply([
                `Self-test observasi marking prekey retry: ${result.ok ? 'lulus' : 'GAGAL'}`,
                ...result.checks.map((check) => `- ${check}`),
            ].join('\n'));
            return;
        }
        const stanzas = runtime?.store?.getRawStanzas?.({ limit: 500 }) ?? [];
        const found = scanRetryPrekeyReceipts(stanzas);
        const withKeys = found.filter((entry) => entry.hasKeys);
        const reused = withKeys.filter((entry) => entry.preKeyReuseCount > 1);
        const presence = await storedPreKeyPresence(
            runtime?.suki?.authState?.keys,
            withKeys.map((entry) => entry.preKeyId),
        );
        const lines = [
            `Retry receipt keluar (500 stanza terakhir): ${found.length}, dengan key bundle: ${withKeys.length}.`,
            `- prekey id dipakai ulang di receipt lain: ${reused.length}`,
            `- keys muncul di bawah ambang count 2 (stateless/force): ${found.filter((entry) => entry.keysBelowThreshold).length}`,
            `- keys hilang saat count mencapai 2: ${found.filter((entry) => entry.keysMissingAtThreshold).length}`,
        ];
        for (const entry of withKeys.slice(0, 10)) {
            lines.push(`- ke ${entry.to ?? '-'} count ${entry.count ?? '-'} prekey ${entry.preKeyId ?? '-'} signed ${entry.signedPreKeyId ?? '-'} reuse ${entry.preKeyReuseCount}x, masih tersimpan: ${presence.get(entry.preKeyId) ?? 'tidak dicek'}`);
        }
        if (!found.length) {
            lines.push('Belum ada retry receipt keluar di jendela stanza ini.');
        }
        lines.push('WA Web menandai prekey bundle sebagai uploaded + direct-distribution; Baileys tidak punya marking itu, jadi observasi ini hanya membaca id (bukan key bytes) dan tidak menandai/menghapus apa pun.');
        await m.reply(lines.join('\n'));
    },
};
