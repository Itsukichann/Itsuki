/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { externalPatchSelfTest } from '../../lib/syncd-external-patch.js';

export default {
    name: 'extpatch',
    aliases: ['externalpatch'],
    description: 'Self-test mock bentuk syncd external patch: enkripsi blob md-app-state, externalMutations reference, encode SyncdPatch, roundtrip lokal (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     */
    async run(m) {
        try {
            const result = externalPatchSelfTest();
            const lines = [
                'Self-test syncd external patch (mock lokal):',
                `- media type md-app-state, HKDF info "${result.info}"`,
                `- blob mutasi mock ${result.blobBytes} byte, terenkripsi ${result.encryptedBytes} byte (AES-256-CBC + trailer HMAC 10 byte)`,
                `- SyncdPatch ter-encode ${result.patchBytes} byte dengan externalMutations (directPath/handle mock)`,
                `- decrypt roundtrip ${result.decryptOk ? 'ok' : 'GAGAL'}, tamper ${result.tamperRejected ? 'ditolak' : 'LOLOS'}, reference hasil decode ${result.referenceOk ? 'cocok' : 'BEDA'}`,
                '- WA Web meng-external-kan patch bila jumlah mutasi melewati batas inline (AB, clamp 100-2000) atau protobuf patch melewati batas ukuran (AB, clamp 10-100 KB); nilai AB tidak dibaca di sini',
                '',
                'Batas jujur: mock saja. Tidak ada upload MMS dan tidak ada mutasi app-state yang dikirim; jalur kirim nyata belum diaktifkan.',
            ];
            await m.reply(lines.join('\n'));
        } catch (error) {
            await m.reply(`Self-test external patch gagal: ${error?.message ?? error}`);
        }
    },
};
