/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    classifyOhaiIssuance,
    formatPreflightVerdict,
} from '../../lib/credential-issuance-preflight.js';
import { fetchOhaiKeyConfig, hpkeSelfTest } from '../../lib/ohai-hpke.js';

export default {
    name: 'ohaiprobe',
    aliases: ['ohai', 'hpke'],
    description: 'Self-test HPKE lokal (DHKEM X25519 + HKDF-SHA256, AES-128-GCM dan ChaCha20Poly1305); .ohaiprobe preflight tanpa fetch, tanpa argumen coba fetch config kunci OHAI via MEX persis WA Web (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 30000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {string[]} [runtime.args] - Words after the command.
     */
    async run(m, runtime) {
        const lines = ['Probe OHAI/HPKE:', 'Self-test lokal (RFC 9180 base mode, bentuk wa-diff Hpke):'];
        for (const result of hpkeSelfTest()) {
            lines.push(`- ${result.aeadName} (aeadId ${result.aeadId}): enc ${result.encBytes} byte, ciphertext ${result.ciphertextBytes} byte, roundtrip ${result.roundtripOk ? 'ok' : 'GAGAL'}, tamper ${result.tamperRejected ? 'ditolak' : 'LOLOS'}, exporter ${result.exporterMatch ? 'cocok' : 'BEDA'}`);
        }
        if (String(runtime?.args?.[0] ?? '').toLowerCase() === 'preflight') {
            lines.push('', 'Preflight issuance (tidak ada iq/fetch dikirim):', ...formatPreflightVerdict(classifyOhaiIssuance()));
            await m.reply(lines.join('\n'));
            return;
        }
        lines.push('', 'Fetch config kunci OHAI via MEX (query WAWebFetchOHAIKeyConfigJobQuery):');
        try {
            const config = await fetchOhaiKeyConfig(runtime.suki);
            if (config.ok) {
                const expires = new Date(config.expirationDate * 1000).toISOString();
                lines.push(
                    `- ${config.configCount} config diterima, dipilih yang kedaluwarsanya paling akhir`,
                    `- kemId ${config.kemId}, kdfId ${config.kdfId}, aeadId ${config.aeadId}, keyId ${config.keyId}`,
                    `- public key ${config.publicKeyBytes} byte, fingerprint ${config.publicKeyFingerprint ?? '-'}`,
                    `- kedaluwarsa ${expires}, id ${config.idsSupported ? 'didukung primitif lokal' : 'TIDAK didukung primitif lokal'}`,
                    '',
                    'Preflight issuance:',
                    ...formatPreflightVerdict(classifyOhaiIssuance({ config })),
                );
            } else if (config.reason === 'non-json') {
                lines.push(`- balasan MEX bukan JSON (${config.replyBytes} byte, awal ${config.replyHeadHex}); kemungkinan argo-encoded seperti query MEX lain, config tidak bisa dibaca dari sini`);
            } else {
                lines.push(`- config tidak tersedia (${config.reason})`);
            }
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            lines.push(`- fetch gagal${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
        lines.push('', 'Batas jujur: ini hanya primitif HPKE lokal dan fetch config; tidak ada request OHAI/gateway yang dikirim dan tidak ada plaintext yang di-seal ke kunci server.');
        await m.reply(lines.join('\n'));
    },
};
