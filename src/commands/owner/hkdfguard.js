/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    auditHkdfMediaTypes,
    hkdfMediaTypeGuardMockSelfTest,
} from '../../lib/hkdf-media-type-guard.js';

export default {
    name: 'hkdfguard',
    aliases: ['hkdfcomplete', 'mediatypes'],
    description: 'Guard kelengkapan domain HKDF semua media type terhadap Baileys terpasang; .hkdfguard mock untuk self-test (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        if (String(runtime?.args?.[0] ?? '').toLowerCase() === 'mock') {
            const result = await hkdfMediaTypeGuardMockSelfTest();
            await m.reply([
                `Self-test guard HKDF media type: ${result.ok ? 'lulus' : 'GAGAL'}`,
                ...result.checks.map((check) => `- ${check}`),
            ].join('\n'));
            return;
        }
        const audit = await auditHkdfMediaTypes();
        const lines = [
            `Guard HKDF media type: ${audit.complete ? 'lengkap' : 'ADA MASALAH'} (${audit.rows.length} tipe diaudit).`,
        ];
        for (const row of audit.problems) {
            lines.push(`- MASALAH ${row.type}: ${row.verdict}, diharapkan ${row.expected ?? 'tanpa info'}, aktual ${row.actual ?? 'tanpa info'}`);
        }
        for (const row of audit.unproven) {
            lines.push(`- belum terbukti ${row.type}: ${row.verdict}, aktual ${row.actual ?? 'tanpa info'}`);
        }
        if (audit.complete) {
            lines.push('Semua domain yang terbukti cocok; tipe belum terbukti hanya dilaporkan, tidak diasertakan.');
        }
        lines.push('Guard ini menangkap domain yang hilang/berubah/fabricated setelah bump Baileys sebelum jadi MAC error di pesan asli.');
        await m.reply(lines.join('\n'));
    },
};
