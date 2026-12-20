/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    ownDeviceNotifyMockSelfTest,
    scanOwnDeviceNotifications,
} from '../../lib/own-device-notify-observe.js';

export default {
    name: 'owndevobs',
    aliases: ['owndevice', 'devnotify'],
    description: 'Observasi notifikasi perubahan device akun sendiri dari raw stanza; .owndevobs mock untuk self-test (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        if (String(runtime?.args?.[0] ?? '').toLowerCase() === 'mock') {
            const result = ownDeviceNotifyMockSelfTest();
            await m.reply([
                `Self-test observasi device sendiri: ${result.ok ? 'lulus' : 'GAGAL'}`,
                ...result.checks.map((check) => `- ${check}`),
            ].join('\n'));
            return;
        }
        const ownJids = [runtime?.suki?.user?.id, runtime?.suki?.user?.lid].filter(Boolean);
        const stanzas = runtime?.store?.getRawStanzas?.({ limit: 500 }) ?? [];
        const found = scanOwnDeviceNotifications(stanzas, ownJids);
        const lines = [`Notifikasi device akun sendiri (500 stanza terakhir): ${found.length}.`];
        for (const entry of found.slice(0, 10)) {
            const devices = entry.devices.map((device) => device.device).join(',') || '-';
            lines.push(`- ${entry.action} device [${devices}]${entry.appearedDevices.length ? `, baru muncul [${entry.appearedDevices.join(',')}]` : ''}${entry.vanishedDevices.length ? `, hilang [${entry.vanishedDevices.join(',')}]` : ''}${entry.ownDeviceRemoved ? ', DEVICE BOT SENDIRI TERHAPUS' : ''}${entry.hasKeyIndexList ? ', ada key-index-list' : ''}`);
        }
        if (!found.length) {
            lines.push('Belum ada notifikasi devices untuk akun sendiri di jendela ini; companion baru yang ditautkan akan muncul di sini.');
        }
        lines.push('Observasi saja: Baileys tetap yang menerapkan delta device dan menghapus sesi device yang dihapus; modul ini tidak menyentuh sesi/cache/device-list, dan device_hash hanya dilaporkan panjangnya.');
        await m.reply(lines.join('\n'));
    },
};
