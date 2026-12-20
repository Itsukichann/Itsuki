/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    previewMediaKeysMockSelfTest,
    probePreviewMediaKeys,
} from '../../lib/preview-media-keys-probe.js';

export default {
    name: 'previewkeys',
    aliases: ['previewkey', 'thumbkeys'],
    description: 'Probe media key preview/thumbnail terhadap hkdfInfoKey Baileys terpasang; .previewkeys mock untuk self-test (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        if (String(runtime?.args?.[0] ?? '').toLowerCase() === 'mock') {
            const result = await previewMediaKeysMockSelfTest();
            await m.reply([
                `Self-test probe media key preview: ${result.ok ? 'lulus' : 'GAGAL'}`,
                ...result.checks.map((check) => `- ${check}`),
            ].join('\n'));
            return;
        }
        const results = await probePreviewMediaKeys();
        const lines = ['Probe media key preview (hkdfInfoKey Baileys terpasang):'];
        for (const entry of results) {
            lines.push(`- ${entry.type}: ${entry.verdict}${entry.info ? `, info "${entry.info}"` : ', tanpa info'}${entry.roundtripOk !== undefined ? `, roundtrip mock ${entry.roundtripOk ? 'ok' : 'GAGAL'}` : ''} (${entry.note})`);
        }
        lines.push('WA Web tidak menurunkan media key untuk preview/biz-cover-photo/native_flow; info string untuk tipe itu berarti fabricated dan akan salah decrypt. Thumbnail terenkripsi memakai mediaKey pesan di bawah info thumbnail-*. Mock memakai mediaKey acak sekali pakai.');
        await m.reply(lines.join('\n'));
    },
};
