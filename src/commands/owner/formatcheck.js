/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { declaredFormatMockSelfTest } from '../../lib/declared-format-verify.js';

export default {
    name: 'formatcheck',
    aliases: ['declaredformat', 'sniffformat'],
    description: 'Verifikasi format terdeklarasi vs magic bytes terdeteksi; .formatcheck mock untuk self-test (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const action = String(runtime?.args?.[0] ?? '').toLowerCase();
        if (action !== '' && action !== 'mock') {
            await m.reply('Pakai .formatcheck atau .formatcheck mock. Pemeriksaan media asli belum terhubung ke jalur download.');
            return;
        }
        const result = declaredFormatMockSelfTest();
        await m.reply([
            `Self-test verifikasi format terdeklarasi: ${result.ok ? 'lulus' : 'GAGAL'}`,
            ...result.checks.map((check) => `- ${check}`),
            'Ini sinyal konsistensi, bukan bukti keamanan: file polyglot bisa memenuhi dua magic, dan magic tidak dikenal dilaporkan unknown.',
        ].join('\n'));
    },
};
