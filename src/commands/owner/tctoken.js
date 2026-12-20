/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    fetchTcBucketParams,
    groupPermissionTokens,
    tcTokenCutoff,
} from '../../lib/tc-token-bucket.js';

function formatDate(seconds) {
    return new Date(seconds * 1000).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    });
}

export default {
    name: 'tctoken',
    aliases: ['tctokens', 'trustedcontact'],
    description: 'Bucket AB token trusted-contact (durasi/jumlah bucket receiver+sender, cutoff kedaluwarsa) dan, di grup, cakupan permission-token map peserta tanpa menampilkan byte token (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} [runtime.store] - Bot store.
     */
    async run(m, runtime) {
        try {
            const nowSeconds = Math.floor(Date.now() / 1000);
            const lines = ['Token trusted-contact (TC):'];
            if (m.isGroup) {
                const result = await groupPermissionTokens(runtime.suki, m.chat, runtime.store);
                const { params, summary } = result;
                lines.push(`- bucket receiver: ${params.receiver.duration} dtk × ${params.receiver.numBuckets}${params.receiver.fromAb ? ' (AB)' : ' (fallback Baileys, AB tidak terbaca)'}`);
                lines.push(`- bucket sender: ${params.sender.duration} dtk × ${params.sender.numBuckets}${params.sender.fromAb ? ' (AB)' : ' (fallback Baileys, AB tidak terbaca)'}`);
                lines.push(`- token receiver kedaluwarsa bila sebelum ${formatDate(result.cutoff)} WIB`);
                lines.push(`- permission map grup ini: ${summary.usable}/${summary.total} peserta punya token berlaku, ${summary.expired} kedaluwarsa, ${summary.missing} belum punya`);
                lines.push(`- token sender jatuh tempo diterbitkan ulang untuk ${summary.senderDue} peserta (bucket sender sudah lewat)`);
            } else {
                const { props, params } = await fetchTcBucketParams(runtime.suki);
                lines.push(`- AB tctoken_duration: ${props.tctoken_duration ?? '-'} (dipakai ${params.receiver.duration} dtk, cap 15552000)`);
                lines.push(`- AB tctoken_num_buckets: ${props.tctoken_num_buckets ?? '-'} (dipakai ${params.receiver.numBuckets})`);
                lines.push(`- AB tctoken_duration_sender: ${props.tctoken_duration_sender ?? '-'} (dipakai ${params.sender.duration} dtk)`);
                lines.push(`- AB tctoken_num_buckets_sender: ${props.tctoken_num_buckets_sender ?? '-'} (dipakai ${params.sender.numBuckets})`);
                lines.push(`- token receiver kedaluwarsa bila sebelum ${formatDate(tcTokenCutoff(params, nowSeconds))} WIB`);
                lines.push('- jalankan di grup untuk cakupan permission-token map peserta grup itu.');
            }
            lines.push('Metadata saja: byte token tidak pernah ditampilkan atau dicatat; tidak ada token diterbitkan dari perintah ini.');
            await m.reply(lines.join('\n'));
        } catch (error) {
            await m.reply(`Gagal membaca status TC token: ${error?.message ?? error}`);
        }
    },
};
