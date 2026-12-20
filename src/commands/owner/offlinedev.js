/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { scanOfflineDeviceNotifications } from '../../lib/offline-device-deferral.js';

export default {
    name: 'offlinedev',
    aliases: ['devicedefer'],
    description: 'Observasi penundaan notifikasi device saat offline catch-up dari stanza terakhir, tanpa menahan apa pun (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const stanzas = runtime?.store?.getRawStanzas?.({ limit: 500 }) ?? [];
        const report = scanOfflineDeviceNotifications(stanzas);
        const lines = [
            'Notifikasi device vs offline catch-up (observasi saja):',
            `- notifikasi device di 500 stanza terakhir: ${report.deviceNotifications} (hash-only: ${report.hashOnly})`,
            `- yang akan ditunda gate deferral: ${report.wouldDefer}`,
        ];
        for (const entry of report.entries.slice(-5)) {
            lines.push(`- dari ${entry.from ?? '-'}: device ${entry.deviceCount}, offline ${entry.offline ? 'ya' : 'tidak'}, saat catch-up ${entry.duringCatchUp ? 'ya' : 'tidak'}, tunda ${entry.wouldDefer ? 'ya' : 'tidak'}`);
        }
        lines.push('Tidak ada notifikasi yang benar-benar ditahan; observer live belum terpasang ke jalur frame.');
        await m.reply(lines.join('\n'));
    },
};
