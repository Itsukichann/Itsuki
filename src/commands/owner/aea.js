/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { listAeaObservations } from '../../lib/aea-observe.js';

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
    name: 'aea',
    aliases: ['attestation'],
    description: 'Lihat observasi pasif AEA (attestation hybrid/non-E2EE) dari pesan masuk (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const observations = listAeaObservations(runtime?.store, 20);
        if (observations.length === 0) {
            await m.reply([
                'Belum ada gossip AEA yang teramati.',
                '',
                'Bot mencatat pasif klaim hybrid/non-E2EE dari messageContextInfo (accountEncryptionAttestation dan deviceListMetadata.senderAccountType), metadata saja, tanpa enforcement. Pemicu alaminya: DM dari nomor bisnis hosted/coex, pesan Meta AI/bot, atau akun bisnis yang menghubungi bot.',
            ].join('\n'));
            return;
        }
        const lines = [`Observasi AEA (${observations.length} terakhir):`];
        for (const entry of observations) {
            const claim = entry.fromAttestation ?? entry.fromIcdc ?? 'e2ee/tidak ada klaim';
            lines.push(`- ${formatTime(entry.at)} WIB ${claim}${entry.carriersAgree ? '' : ' (carrier tidak sepakat)'} chat: ${entry.chat}`);
        }
        await m.reply(lines.join('\n'));
    },
};
