/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { getAbProp } from '../../lib/abprops.js';
import {
    CANONICAL_AUTH_AB_PROPS,
    canonicalAuthEligibility,
    canonicalAuthMockSelfTest,
    canonicalAuthPayloadShapes,
    canonicalAuthSignLocal,
} from '../../lib/canonical-auth.js';
import {
    classifyCanonicalIssuance,
    formatPreflightVerdict,
} from '../../lib/credential-issuance-preflight.js';

export default {
    name: 'canonicalauth',
    aliases: ['canonicalent'],
    description: 'CanonicalAuth lebih dalam: eligibility noise key asli, preflight issuance, sign-local challenge acak (dibuang, tidak dikirim), bentuk payload persis; tanpa issuance (owner saja). Sub: preflight | payload | signlocal | mock.',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     */
    async run(m, runtime) {
        const sub = (runtime?.args?.[0] ?? '').toLowerCase();
        if (sub === 'payload') {
            const lines = ['Bentuk payload CanonicalAuth persis WA Web (nilai di-redact, tidak ada yang dikirim):'];
            for (const shape of canonicalAuthPayloadShapes()) {
                lines.push(
                    '',
                    `- ${shape.step} [${shape.reversible ? 'reversible' : 'TIDAK reversible'}]`,
                    `  field: ${JSON.stringify(shape.fields)}`,
                    `  risiko: ${shape.risk}`,
                );
            }
            lines.push('', 'Transport aslinya XController whatsapp_web (cookie/CSRF sesi web), bukan stanza companion; bot tidak punya sesi itu.');
            await m.reply(lines.join('\n'));
            return;
        }
        if (sub === 'signlocal') {
            const result = canonicalAuthSignLocal(runtime.suki);
            if (!result.ok) {
                await m.reply(`Sign-local gagal: ${result.reason}.`);
                return;
            }
            await m.reply([
                'Sign-local dengan noise key asli bot (challenge acak lokal, signature dibuang):',
                `- signature: ${result.signatureBytes} byte, fingerprint ${result.signatureFingerprint}`,
                `- verify ke noise pub sendiri: ${result.verifyOk ? 'ok' : 'GAGAL'}`,
                `- challenge diubah: ${result.tamperRejected ? 'ditolak' : 'LOLOS'}`,
                '- tidak dikirim ke mana pun; tidak ada challenge server diminta, tidak ada kredensial diterbitkan.',
            ].join('\n'));
            return;
        }
        const lines = ['AB gating canonical entitlement:'];
        const abProps = {};
        for (const name of CANONICAL_AUTH_AB_PROPS) {
            const value = runtime?.suki
                ? await getAbProp(runtime.suki, name).catch(() => null)
                : null;
            abProps[name] = value;
            lines.push(`- ${name} = ${value ?? '(tidak ada)'}`);
        }
        const eligibility = canonicalAuthEligibility(runtime.suki);
        lines.push(
            '',
            'Eligibility proof key (syarat WA Web makeNoiseProofKey):',
            `- device LID: ${eligibility.hasDeviceLid ? 'ada' : 'tidak ada'}, isLid ${eligibility.isLid ? 'ya' : 'tidak'}, companion ${eligibility.isCompanion ? `ya (device ${eligibility.device})` : 'tidak'}`,
            `- noise pub: ${eligibility.noisePubBytes} byte, canonical ${eligibility.noisePubCanonical ? 'ya' : 'tidak'}, fingerprint ${eligibility.noisePubFingerprint ?? '-'}`,
            `- noise priv: ${eligibility.noisePrivBytes} byte (tidak ditampilkan)`,
            `- verdict: ${eligibility.eligible ? 'ELIGIBLE untuk Auth V2' : `belum eligible (${eligibility.reasons.join('; ')})`}`,
            '',
            'Langkah reversible yang bisa dijalankan: .canonicalauth signlocal (sign challenge acak lokal, dibuang) dan .canonicalauth payload (bentuk persis + risiko).',
            'Yang TIDAK dilakukan: minta challenge server, POST /auth/noise/token/ atau /auth/token/ (issuance kredensial), dan minta nonce ke HP.',
            '',
            'Preflight issuance:',
            ...formatPreflightVerdict(classifyCanonicalIssuance({
                keyEligible: eligibility.eligible,
                keyReasons: eligibility.reasons,
                abProps,
                hasWhatsappWebSession: false,
                flowImplemented: false,
            })),
        );
        if (sub === 'mock') {
            const test = canonicalAuthMockSelfTest();
            lines.push(
                '',
                `Mock kunci sekali pakai (challenge ${test.challengeEncoding} ${test.challengeChars} char): verify ${test.verifyOk ? 'ok' : 'GAGAL'}, tamper ${test.tamperRejected ? 'ditolak' : 'LOLOS'}, prefix salah ${test.wrongPrefixRejected ? 'ditolak' : 'LOLOS'}, companion eligible ${test.companionEligible ? 'ya' : 'TIDAK'}, device 0 ditolak ${test.primaryRejected ? 'ya' : 'TIDAK'}, PN ditolak ${test.phoneNumberRejected ? 'ya' : 'TIDAK'}.`,
            );
        }
        await m.reply(lines.join('\n'));
    },
};
