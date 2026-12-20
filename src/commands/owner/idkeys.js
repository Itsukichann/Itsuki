/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { fetchIdentityKeys, identityFingerprint } from '../../lib/identity-keys-iq.js';

export default {
    name: 'idkeys',
    aliases: ['identitykeys'],
    description: 'Ambil identity key semua device kontak lewat IQ encrypt/identity tanpa membuat sesi: .idkeys <nomor>, mention, atau balas pesan kontak (owner saja).',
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
        const { suki } = runtime;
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
            await m.reply(`Pakai ${prefix}idkeys <nomor>, mention kontaknya, balas pesan kontak dengan ${prefix}idkeys, atau jalankan di DM kontak.`);
            return;
        }
        try {
            const result = await fetchIdentityKeys(suki, target);
            const lines = [`Identity key dari server untuk ${target}:`];
            for (const attempt of result.attempts) {
                const got = attempt.entries.filter((entry) => entry.identity).length;
                lines.push(`Bentuk ${attempt.form}: ${attempt.devices.length} device ditanya, ${got} identity key kembali${attempt.error ? `, error${attempt.code ? ` kode ${attempt.code}` : ''}: ${attempt.error}` : ''}`);
            }
            for (const entry of result.entries) {
                if (entry.error) {
                    lines.push(`${entry.jid ?? 'device tanpa jid'}: error ${entry.error.code ?? '-'} ${entry.error.text ?? ''}`.trimEnd());
                    continue;
                }
                if (!entry.identity) {
                    lines.push(`${entry.jid ?? 'device tanpa jid'}: tidak ada identity key di balasan`);
                    continue;
                }
                lines.push(
                    `${entry.jid}: type ${entry.type ?? '-'}, ${entry.identity.length} byte${entry.hasAeaEvidence ? ', ada bukti AEA' : ''}`,
                    `  base64: ${entry.identity.toString('base64')}`,
                    `  fingerprint: ${identityFingerprint(entry.identity)}`,
                    `  store: ${entry.stored}`,
                );
            }
            if (!result.entries.some((entry) => entry.identity)) {
                lines.push('Server tidak memberi identity key; nomor mungkin tidak terdaftar atau bentuk JID-nya ditolak.');
            }
            lines.push('Hasil ini hanya dibaca, tidak disimpan dan tidak ada sesi yang dibuat.');
            await m.reply(lines.join('\n'));
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal mengambil identity key${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
    },
};
