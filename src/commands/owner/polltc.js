/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { listPollVoteTcObservations } from '../../lib/poll-vote-tc.js';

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

const HASH_LABELS = {
    match: 'hash nama cocok',
    mismatch: 'hash nama BEDA dari poll tersimpan',
    'no-metadata': 'tanpa metadata TC',
    'unknown-poll': 'poll tidak ada di store',
    'malformed-hash': 'hash rusak',
};
const EDIT_LABELS = {
    match: 'edit terakhir cocok',
    mismatch: 'edit terakhir BEDA dari yang bot tahu',
    absent: 'tanpa lastEditStanzaId',
    'unknown-edit': 'edit terakhir belum bot ketahui',
};

export default {
    name: 'polltc',
    aliases: ['poll-tc'],
    description: 'Lihat observasi pasif metadata TC vote poll (pollNameHash dan lastEditStanzaId); vote tidak pernah ditolak karenanya (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const observations = listPollVoteTcObservations(runtime?.store, 20);
        if (observations.length === 0) {
            await m.reply([
                'Belum ada vote poll yang teramati metadata TC-nya.',
                '',
                'Bot mencatat pasif pollUpdateMessage.metadata (pollNameHash = SHA-256 nama poll yang voter lihat, lastEditStanzaId = edit poll terakhir yang voter terima) dan membandingkannya dengan poll tersimpan. Vote tidak pernah ditolak atau dibuang karena hasil perbandingan ini.',
                '',
                'Cara memicu: buat poll pakai .poll, lalu vote dari HP lain/nomor lain, kemudian jalankan .polltc lagi. Untuk melihat lastEditStanzaId terisi, edit dulu poll-nya pakai .polledit lalu vote lagi.',
            ].join('\n'));
            return;
        }
        const lines = [`Observasi TC vote poll (${observations.length} terakhir):`];
        for (const entry of observations) {
            const poll = entry.pollName ? `"${entry.pollName}"` : `poll ${entry.pollId ?? '?'}`;
            lines.push(`- ${formatTime(entry.at)} WIB ${poll}: ${HASH_LABELS[entry.hashVerdict] ?? entry.hashVerdict}, ${EDIT_LABELS[entry.lastEditVerdict] ?? entry.lastEditVerdict} (voter ${entry.voter ?? '?'})`);
        }
        lines.push('', 'Hash beda bisa berarti voter melihat nama poll sebelum/sesudah edit yang belum bot simpan; ini observasi saja, vote tetap diproses seperti biasa.');
        await m.reply(lines.join('\n'));
    },
};
