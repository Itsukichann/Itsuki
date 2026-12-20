/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { fetchPreKeyDigestComparison } from '../../lib/prekey-digest-compare.js';

export default {
    name: 'prekeydigest',
    aliases: ['digestcompare'],
    description: 'Bandingkan digest key bundle server dengan kandidat lokal secara penuh, read-only tanpa upload pre-key (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, runtime) {
        try {
            const result = await fetchPreKeyDigestComparison(runtime.suki);
            const lines = ['Digest pre-key (read-only, tanpa upload):'];
            if (result.verdict === 'match') {
                lines.push(`- hasil: COCOK penuh dengan ${result.matched}`);
            } else if (result.verdict === 'no-digest-bytes') {
                lines.push('- hasil: server tidak membawa byte digest di balasan (node ada/tidak saja yang bisa dipastikan)');
            } else {
                lines.push(`- hasil: belum terpetakan, digest server ${result.serverDigestBytes} byte tidak sama dengan ${result.candidates} kandidat lokal (indeterminate, bukan bukti bundle rusak)`);
            }
            if (result.serverDigestFingerprint) {
                lines.push(`- sidik digest server: ${result.serverDigestFingerprint}`);
            }
            lines.push(`- signed pre-key id: ${result.signedPreKeyId ?? 'tidak diketahui'}, registration id: ${result.registrationId ?? 'tidak diketahui'}`);
            lines.push('digestKeyBundle Baileys tidak dipakai karena ia meng-upload pre-key bila node digest absen.');
            await m.reply(lines.join('\n'));
        } catch (error) {
            await m.reply(`Digest pre-key gagal dibaca: ${error?.message ?? error}`);
        }
    },
};
