/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { fetchAeaAttestation } from '../../lib/aea-observe.js';

/**
 * @param {object} report - Result from fetchAeaAttestation.
 * @returns {string} Owner-facing result lines.
 */
function formatReport(report) {
    const lines = [`Verifikasi attestation AEA (${report.wireJid}):`];
    if (report.kind === 'no_bundle') {
        lines.push('Server tidak mengembalikan bundle apa pun; attestation tidak bisa dinilai.');
        return lines.join('\n');
    }
    if (report.kind === 'error') {
        lines.push(`Server menolak fetch bundle${report.error.code ? ` (kode ${report.error.code})` : ''}${report.error.text ? `: ${report.error.text}` : ''}.`);
        return lines.join('\n');
    }
    lines.push(`Identity primary di bundle: ${report.identityBytes} byte, fingerprint ${report.identityFingerprint ?? '-'}`);
    if (report.kind === 'absent') {
        lines.push(
            'Tidak ada non_e2ee_attestation di bundle.',
            'Itu bukan bukti akun e2ee: attestation hanya pernah menyatakan hybrid/non-E2EE, dan server bisa saja tidak menyertakannya.',
        );
    } else if (report.kind === 'force_override') {
        lines.push('Bundle membawa force_override_e2ee_state: server memaksa state e2ee untuk akun ini, tanpa klaim bertanda tangan.');
    } else if (report.kind === 'malformed') {
        lines.push(`Attestation ada tapi malformed (${report.verdict.failure}); klaimnya tidak dipercaya.`);
    } else if (report.verdict.verified) {
        lines.push(`Klaim ${report.claimedLabel} TERVERIFIKASI: signature Curve25519 atas [6, 7] || payload (${report.payloadBytes} byte) cocok dengan identity primary di bundle.`);
    } else {
        lines.push(`Klaim ${report.claimedLabel} GAGAL verifikasi (${report.verdict.failure}); klaimnya tidak dipercaya.`);
    }
    lines.push(
        '',
        'Read-only: bundle tidak dijadikan sesi, tidak ada state yang disimpan, dan tidak ada downgrade yang ditegakkan. Fetch bundle bisa memakai satu one-time pre-key kontak itu di server.',
    );
    return lines.join('\n');
}

export default {
    name: 'aeaverify',
    aliases: ['verifyaea'],
    description: 'Verifikasi attestation AEA di bundle pre-key kontak: .aeaverify <nomor>, mention, atau balas pesan kontak (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {string[]} [runtime.args] - Words after the command.
     * @param {string} [runtime.prefix] - Command prefix for the usage text.
     */
    async run(m, runtime) {
        const prefix = runtime?.prefix ?? '.';
        const digits = String(runtime?.args?.[0] ?? '').replace(/^\+/, '').replace(/[\s-]/g, '');
        let target;
        if (/^\d{5,15}$/.test(digits)) {
            target = `${digits}@s.whatsapp.net`;
        } else if (m.mentions?.[0]) {
            target = m.mentions[0];
        } else if (m.quoted?.key?.participant || m.quoted?.sender) {
            target = m.quoted.key.participant ?? m.quoted.sender;
        } else if (!m.isGroup && m.chat.endsWith('@s.whatsapp.net')) {
            target = m.chat;
        }
        if (!target) {
            await m.reply(`Pakai ${prefix}aeaverify <nomor>, mention kontaknya, balas pesan kontak dengan ${prefix}aeaverify, atau jalankan di DM kontak.`);
            return;
        }
        try {
            const report = await fetchAeaAttestation(runtime.suki, target);
            await m.reply(formatReport(report));
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal verifikasi attestation AEA${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
    },
};
