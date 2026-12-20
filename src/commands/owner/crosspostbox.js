/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { getAbProp } from '../../lib/abprops.js';
import {
    crosspostingSecretboxMockSelfTest,
    probeCrosspostingAb,
} from '../../lib/status-crossposting-secretbox.js';

export default {
    name: 'crosspostbox',
    aliases: ['crossposting', 'secretbox'],
    description: 'Probe AB status crossposting (read-only) dan mock envelope secretbox lokal; tanpa issuance (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, runtime) {
        if (String(runtime?.args?.[0] ?? '').toLowerCase() === 'mock') {
            const result = await crosspostingSecretboxMockSelfTest();
            await m.reply([
                `Self-test mock secretbox crossposting: ${result.ok ? 'lulus' : 'GAGAL'}`,
                ...result.checks.map((check) => `- ${check}`),
            ].join('\n'));
            return;
        }
        const results = await probeCrosspostingAb(
            (name) => getAbProp(runtime.suki, name),
        );
        const lines = ['Probe AB status crossposting (read-only):'];
        for (const entry of results) {
            lines.push(`- ${entry.name} = ${entry.error ? `gagal dibaca (${entry.error})` : entry.value ?? '(tidak ada)'}`);
        }
        lines.push('Tidak ada issuance, upload, atau status yang dikirim. Baileys dan dependensi bot tidak punya secretbox/XSalsa20-Poly1305, jadi envelope di .crosspostbox mock hanya mock framing AES-GCM lokal, bukan wire-compatible.');
        await m.reply(lines.join('\n'));
    },
};
