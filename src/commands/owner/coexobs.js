/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { listCoexV2Observations } from '../../lib/coexv2-bot-secret-observe.js';

export default {
    name: 'coexobs',
    aliases: ['coexv2'],
    description: 'Observasi metadata CoexV2 bot-secret: keberadaan botMetadata/targetId/secret/expiry saja (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const entries = listCoexV2Observations(runtime?.store);
        const lines = [
            'Observasi CoexV2 bot-secret (metadata saja, secret tidak disimpan):',
            `- tercatat: ${entries.length}`,
            `- dengan targetId: ${entries.filter((entry) => entry.hasTargetId).length}, dengan messageSecret: ${entries.filter((entry) => entry.hasMessageSecret).length}, dengan expiry: ${entries.filter((entry) => entry.hasExpiry).length}`,
            `- recoveryApplicable (botMetadata + targetId): ${entries.filter((entry) => entry.recoveryApplicable).length}`,
        ];
        for (const entry of entries.slice(-10).reverse()) {
            lines.push(`- ${entry.chat ?? '-'} fields [${entry.botMetadataFields.join(', ')}] targetId ${entry.hasTargetId ? 'ada' : 'tidak'}, secret ${entry.messageSecretBytes ?? 0} byte, expiry ${entry.hasExpiry ? (entry.expiryPast ? 'lewat' : 'aktif') : 'tidak ada'}`);
        }
        if (!entries.length) {
            lines.push('Belum ada pesan ber-botMetadata tercatat; handler pasif menunggu sampel relay live.');
        }
        await m.reply(lines.join('\n'));
    },
};
