/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { probePqBundles } from '../../lib/pq-probe.js';

/**
 * @param {object} result - Result from probePqBundles.
 * @param {string} scope - Whose bundles were probed.
 * @returns {string} Owner-facing result lines.
 */
function formatResult(result, scope) {
    const lines = [
        `Probe PQ/Kyber (${scope}):`,
        `Device diminta: ${result.devicesRequested}, bundle kembali: ${result.devices.length}`,
    ];
    for (const entry of result.devices) {
        if (entry.error) {
            lines.push(`- device ${entry.device}: error${entry.error.code ? ` ${entry.error.code}` : ''}${entry.error.text ? ` ${entry.error.text}` : ''}`);
        } else if (entry.pq) {
            lines.push(`- device ${entry.device}: pqkey ADA, id ${entry.pq.keyId ?? '?'}, public key ${entry.pq.publicKeyBytes} byte, signature ${entry.pq.signatureBytes} byte${entry.pq.validShape ? ' (bentuk ML-KEM-1024 valid)' : ' (ukuran tidak sesuai ML-KEM-1024)'}, fingerprint ${entry.pq.fingerprint ?? '-'}`);
        } else {
            lines.push(`- device ${entry.device}: pqkey tidak ada (identity ${entry.hasIdentity ? 'ada' : 'tidak ada'}, skey ${entry.hasSignedPreKey ? 'ada' : 'tidak ada'}, prekey ${entry.hasPreKey ? 'ada' : 'tidak ada'})`);
        }
        const extraTags = entry.pqTags.filter((tag) => tag !== 'pqkey');
        if (extraTags.length > 0) {
            lines.push(`  tag PQ lain: ${extraTags.join(', ')}`);
        }
    }
    const withPq = result.devices.filter((entry) => entry.pq).length;
    lines.push(
        '',
        withPq > 0
            ? `${withPq} dari ${result.devices.length} device sudah upload Kyber pre-key; server siap memberi sesi PQXDH ke client yang mendukung.`
            : 'Tidak ada device yang membawa Kyber pre-key di bundle-nya.',
        `AB props akun bot: pq_keys_upload=${result.abProps.pq_keys_upload ?? 'tidak ada'}, pq_1on1_message_enabled=${result.abProps.pq_1on1_message_enabled ?? 'tidak ada'}, pq_1on1_messaging_killswitch=${result.abProps.pq_1on1_messaging_killswitch ?? 'tidak ada'}.`,
        'Probe ini read-only: tidak upload kunci, tidak membuat sesi PQ. Fetch bundle memakai satu one-time pre-key per device di server.',
    );
    return lines.join('\n');
}

export default {
    name: 'pqprobe',
    aliases: ['kyber', 'pqxdh'],
    description: 'Probe Kyber/PQXDH pre-key di bundle device: .pqprobe untuk akun bot sendiri, .pqprobe <nomor>, mention, atau balas pesan kontak (owner saja).',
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
     * @param {string} [runtime.prefix] - Command prefix for the usage text.
     */
    async run(m, runtime) {
        const { suki } = runtime;
        const prefix = runtime?.prefix ?? '.';
        const digits = String(runtime?.args?.[0] ?? '').replace(/^\+/, '').replace(/[\s-]/g, '');
        let target;
        let scope = 'akun bot sendiri';
        if (/^\d{5,15}$/.test(digits)) {
            target = `${digits}@s.whatsapp.net`;
            scope = digits;
        } else if (m.mentions?.[0]) {
            target = m.mentions[0];
            scope = 'kontak yang di-mention';
        } else if (m.quoted?.key?.participant || m.quoted?.sender) {
            target = m.quoted.key.participant ?? m.quoted.sender;
            scope = 'pengirim pesan yang di-reply';
        } else if (runtime?.args?.[0]) {
            await m.reply(`Pakai ${prefix}pqprobe untuk akun bot sendiri, ${prefix}pqprobe <nomor>, mention kontaknya, atau balas pesan kontak dengan ${prefix}pqprobe.`);
            return;
        }
        try {
            const result = await probePqBundles(suki, target);
            await m.reply(formatResult(result, scope));
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal probe PQ/Kyber${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
    },
};
