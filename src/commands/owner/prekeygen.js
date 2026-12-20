/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { auditSocketPreKeyGeneration } from '../../lib/prekey-generation-audit.js';

export default {
    name: 'prekeygen',
    aliases: ['prekeyaudit'],
    description: 'Audit counter generasi pre-key, read-only: .prekeygen (owner saja).',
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
        const audit = await auditSocketPreKeyGeneration(runtime.suki, { withServerCount: true });
        const lines = [
            'Audit generasi pre-key (read-only, tidak ada kunci dibuat/diupload):',
            `- nextPreKeyId: ${audit.nextPreKeyId ?? 'tidak ada'}`,
            `- firstUnuploadedPreKeyId: ${audit.firstUnuploadedPreKeyId ?? 'tidak ada'}`,
            `- backlog belum terupload: ${audit.unuploadedBacklog ?? 'tidak diketahui'}`,
            `- signed pre-key id: ${audit.signedPreKeyId ?? 'tidak ada'}`,
            `- pre-key di server: ${audit.serverCount ?? 'gagal dibaca'}`,
            audit.healthy ? '- anomali: tidak ada' : `- anomali: ${audit.anomalies.join(', ')}`,
        ];
        await m.reply(lines.join('\n'));
    },
};
