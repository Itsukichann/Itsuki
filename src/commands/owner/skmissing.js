/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { summarizeSenderKeyMissing } from '../../lib/group-sender-key-missing.js';

export default {
    name: 'skmissing',
    aliases: ['senderkeymissing'],
    description: 'Klasifikasi group sender-key-missing dari retry receipt dan stanza skmsg grup (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const stanzas = runtime?.store?.getRawStanzas?.({ limit: 500 }) ?? [];
        const summary = summarizeSenderKeyMissing(stanzas);
        const lines = [
            'Group sender-key-missing (500 stanza terakhir):',
            `- retry receipt sender-key grup: ${summary.retries}, stanza skmsg grup: ${summary.groupSkmsg}`,
            `- bucket: offline ${summary.byBucket.offline}, online ${summary.byBucket.online}`,
            `- reason: ${Object.entries(summary.byReason).map(([name, count]) => `${name} ${count}`).join(', ') || 'tidak ada'}`,
        ];
        for (const [chat, count] of summary.topChats) {
            lines.push(`- grup ${chat}: ${count} retry`);
        }
        for (const entry of summary.samples.slice(0, 5)) {
            lines.push(`- ${entry.errorName} di ${entry.chat} dari ${entry.participant ?? '-'} bucket ${entry.bucket}, count ${entry.count ?? '-'}`);
        }
        lines.push('Bucket install_pending dan offline_backlog_pending tidak teramati dari Baileys (tidak ada API install-pending/queue-depth), jadi tidak ditebak. Observasi saja, retry tidak diubah.');
        await m.reply(lines.join('\n'));
    },
};
