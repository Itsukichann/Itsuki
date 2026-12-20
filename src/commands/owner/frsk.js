/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { scanFrskMessages, scanFrskStanzas } from '../../lib/frsk-observe.js';

export default {
    name: 'frsk',
    aliases: ['fastratchet', 'frskmsg'],
    description: 'Observasi pasif fast-ratchet frskmsg di raw stanza dan pesan tersimpan (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const stanzas = runtime?.store?.getRawStanzas?.({ limit: 500 }) ?? [];
        const scan = scanFrskStanzas(stanzas);
        const stored = runtime?.store?.listMessages?.(m.chat, 200) ?? [];
        const fieldSightings = scanFrskMessages(stored);
        const types = Object.entries(scan.encTypes)
            .map(([type, count]) => `${type}: ${count}`)
            .join(', ') || 'tidak ada';
        const lines = [
            'Observasi fast-ratchet (frskmsg), pasif:',
            `- stanza message dipindai: ${scan.messages}`,
            `- tipe enc: ${types}`,
            `- frskmsg terlihat: ${scan.sightings.length}`,
            `- field fastRatchetKeySenderKeyDistributionMessage di pesan chat ini: ${fieldSightings.length}`,
        ];
        for (const sighting of scan.sightings.slice(0, 10)) {
            lines.push(`- ${sighting.direction} chat ${sighting.chat ?? '-'} participant ${sighting.participant ?? '-'} v=${sighting.version ?? '-'} mediatype=${sighting.mediatype ?? '-'}`);
        }
        lines.push('WA Web tidak punya modul frsk dan Baileys menolak tipe ini sebagai Unknown e2e type; nol berarti fast-ratchet memang tidak dipakai ke companion ini. Tidak ada yang didecrypt atau dikirim oleh probe ini.');
        await m.reply(lines.join('\n'));
    },
};
