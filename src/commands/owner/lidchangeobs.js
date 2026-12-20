/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { listLidChangeObservations, scanLidMexStanzas } from '../../lib/lid-change-observe.js';

export default {
    name: 'lidchangeobs',
    aliases: ['lidchange', 'lidmex'],
    description: 'Observasi pasif perubahan LID: lid-mapping.update, stub CHANGE_LID, stanza iq/notification ber-lid/mex (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const entries = listLidChangeObservations(runtime?.store);
        const stanzas = runtime?.store?.getRawStanzas?.({ limit: 500 }) ?? [];
        const mexMatches = scanLidMexStanzas(stanzas);
        const verdicts = {};
        for (const entry of entries) {
            const label = entry.verdict ?? entry.kind;
            verdicts[label] = (verdicts[label] ?? 0) + 1;
        }
        const lines = [
            'Observasi perubahan LID (pasif, tidak ada query MEX yang dikirim):',
            `- tercatat: ${entries.length} (${Object.entries(verdicts).map(([name, count]) => `${name} ${count}`).join(', ') || 'tidak ada'})`,
            `- stanza iq/notification ber-lid/mex di 500 terakhir: ${mexMatches.length}`,
        ];
        for (const entry of entries.slice(-10).reverse()) {
            lines.push(entry.kind === 'change-lid-stub'
                ? `- stub CHANGE_LID di ${entry.chat ?? '-'} dari ${entry.participant ?? '-'}`
                : `- ${entry.verdict}: ${entry.pn} -> ${entry.lid}${entry.previousLid && entry.verdict === 'changed' ? ` (sebelumnya ${entry.previousLid})` : ''}`);
        }
        for (const match of mexMatches.slice(0, 5)) {
            lines.push(`- stanza ${match.tag} type ${match.type ?? '-'} xmlns ${match.xmlns ?? '-'} mentions [${match.mentions.join(', ')}]`);
        }
        lines.push('Query MEX LID-change tidak ditebak: tidak ada query_id yang terbukti dari Baileys/wa-diff.');
        await m.reply(lines.join('\n'));
    },
};
