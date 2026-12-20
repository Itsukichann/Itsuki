/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { hkdfDomainSelfTest } from '../../lib/hkdf-domains.js';

export default {
    name: 'hkdf',
    aliases: ['hkdfdomains'],
    description: 'Tampilkan domain HKDF media ads-image/ads-video/maiba-file/preview dan hasil roundtrip self-test (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m) {
        const lines = ['Domain HKDF media (WAWebCryptoMediaTypeInfo):'];
        for (const result of hkdfDomainSelfTest()) {
            if (result.info === undefined) {
                lines.push(`- ${result.type}: info undefined, roundtrip dilewati (${result.note})`);
                continue;
            }
            const roundtrip = result.roundtripOk ? 'roundtrip ok' : 'roundtrip GAGAL';
            const separated = result.domainSeparated ? 'domain terpisah' : 'domain TIDAK terpisah';
            const patched = result.patched
                ? 'Baileys sudah cocok'
                : `Baileys saat ini: ${result.baileysInfo}`;
            lines.push(`- ${result.type}: info "${result.info}", ${roundtrip}, ${separated}, ${patched}`);
        }
        lines.push('', 'Self-test memakai media key acak sekali pakai; tidak ada key material yang ditampilkan.');
        await m.reply(lines.join('\n'));
    },
};
