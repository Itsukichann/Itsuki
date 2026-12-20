/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { listSyncdKeyMismatches, listSyncdKeyShares } from '../../lib/syncd-key-share.js';

function formatTime(at) {
    return new Date(at).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    });
}

export default {
    name: 'syncdshare',
    aliases: ['syncdshares', 'keyshare'],
    description: 'Status validasi share kunci app-state (syncd) yang masuk plus penolakan mismatch keyId sama/keyData beda: valid/tidak, jumlah kunci, fingerprint pendek (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} [runtime.store] - Bot store.
     */
    async run(m, runtime) {
        const observations = listSyncdKeyShares(runtime?.store, 20);
        const mismatches = listSyncdKeyMismatches(runtime?.store, 20);
        if (observations.length === 0 && mismatches.length === 0) {
            await m.reply([
                'Belum ada share kunci app-state (APP_STATE_SYNC_KEY_SHARE) yang teramati.',
                '',
                'Bot memvalidasi setiap share yang masuk (dari perangkat sendiri, keys tidak kosong, keyData 32 byte, keyId tidak duplikat) dan mencatat metadata saja. Share dengan keyId yang sudah tersimpan tapi keyData berbeda ditolak di layer keys.set (kunci lama dipertahankan, seperti WA Web); kunci baru dan share ulang identik tetap disimpan Baileys dan memicu resync. Share biasanya datang saat HP merotasi kunci app-state atau membalas permintaan .syncdkey.',
            ].join('\n'));
            return;
        }
        const valid = observations.filter((entry) => entry.valid).length;
        const lines = [
            observations.length ? `Share kunci app-state (${observations.length} terakhir, ${valid} valid, ${observations.length - valid} tidak valid):` : 'Belum ada share kunci app-state yang teramati.',
        ];
        for (const entry of observations) {
            const fingerprints = (entry.keys ?? [])
                .map((key) => key.keyIdFingerprint ?? '?')
                .join(', ');
            lines.push(`- ${formatTime(entry.at)} WIB ${entry.valid ? 'valid' : 'TIDAK valid'} ${entry.keyCount} kunci [${fingerprints}]`);
            for (const issue of entry.issues ?? []) {
                lines.push(`  masalah: ${issue}`);
            }
            for (const warning of entry.warnings ?? []) {
                lines.push(`  catatan: ${warning}`);
            }
        }
        if (mismatches.length) {
            lines.push('', `Penolakan mismatch (${mismatches.length} terakhir, kunci lama dipertahankan):`);
            for (const entry of mismatches) {
                lines.push(`- ${formatTime(entry.at)} WIB keyId [${entry.keyIdFingerprint ?? '?'}] tersimpan [${entry.existingFingerprint ?? '?'}] vs masuk [${entry.incomingFingerprint ?? '?'}]: ${entry.reason}`);
            }
        }
        lines.push('', 'Metadata saja: byte kunci dan keyId penuh tidak pernah disimpan.');
        await m.reply(lines.join('\n'));
    },
};
