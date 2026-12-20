/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { lookupKeyTransparency } from '../../lib/key-transparency.js';

/**
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} runtime - Command runtime.
 * @returns {string | undefined} Target user JID.
 */
function resolveTarget(m, runtime) {
    const digits = String(runtime?.args?.[0] ?? '').replace(/^\+/, '').replace(/[\s-]/g, '');
    if (/^\d{5,15}$/.test(digits)) {
        return `${digits}@s.whatsapp.net`;
    }
    if (m.mentions?.[0]) {
        return m.mentions[0];
    }
    if (m.quoted?.key?.participant || m.quoted?.sender) {
        return m.quoted.key.participant ?? m.quoted.sender;
    }
    if (!m.isGroup && m.chat.endsWith('@s.whatsapp.net')) {
        return m.chat;
    }
    return undefined;
}

export default {
    name: 'kt',
    aliases: ['keytransparency', 'transparency'],
    description: 'Lookup Key Transparency kontak: .kt <nomor>, mention, balas pesan kontak, atau di DM kontak (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {string} [runtime.prefix] - Command prefix for the usage text.
     */
    async run(m, runtime) {
        const prefix = runtime?.prefix ?? '.';
        const target = resolveTarget(m, runtime);
        if (!target) {
            await m.reply(`Pakai ${prefix}kt <nomor>, mention kontaknya, balas pesan kontak dengan ${prefix}kt, atau jalankan di DM kontak.`);
            return;
        }
        try {
            const result = await lookupKeyTransparency(runtime.suki, target);
            const lines = ['Key Transparency kontak itu:'];
            if (result.kind === 'proof') {
                lines.push(
                    `Proof sejarah: ${result.proofBytes} byte (fingerprint ${result.proofFingerprint ?? '-'})`,
                    `Root hash: epoch ${result.epoch ?? '-'}, ${result.rootHashBytes} byte (fingerprint ${result.rootHashFingerprint ?? '-'}), signature ${result.metaSignatureBytes} byte`,
                );
                if (result.auditor) {
                    lines.push(`Auditor ${result.auditor.id ?? '-'}: message ${result.auditor.messageBytes} byte, pub key ${result.auditor.pubKeyBytes} byte, signature ${result.auditor.signatureBytes} byte`);
                } else {
                    lines.push('Auditor signature: tidak ada di jawaban server.');
                }
            } else if (result.kind === 'lookup-error') {
                lines.push(`Server menjawab error lookup${result.code ? ` ${result.code}` : ''}${result.text ? `: ${result.text}` : ''}.`);
            } else {
                lines.push('Jawaban server kosong/tidak dikenal.');
            }
            lines.push(
                `Device kontak: ${result.devices}, device_key terkirim: ${result.deviceKeysSent}.`,
                'Ini metadata proof dari transparency log; verifikasi proof penuhnya jalan di WASM KT WhatsApp, jadi bot tidak mengklaim identity terverifikasi.',
            );
            await m.reply(lines.join('\n'));
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal lookup Key Transparency${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
    },
};
