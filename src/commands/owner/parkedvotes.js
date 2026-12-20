/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { listParkedPollVotes, resolveParkedPollVotes } from '../../lib/poll-parked-votes.js';

export default {
    name: 'parkedvotes',
    aliases: ['pollparked'],
    description: 'Vote poll yang terparkir karena opsi add-option belum dikenal, plus recheck resolusinya (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const store = runtime?.store;
        const before = listParkedPollVotes(store);
        const pollIds = [...new Set(before.filter((entry) => entry.state === 'parked')
            .map((entry) => entry.pollId))];
        let changed = 0;
        for (const pollId of pollIds) {
            const sample = before.find((entry) => entry.pollId === pollId);
            changed += resolveParkedPollVotes(store, { id: pollId, remoteJid: sample?.chat }).length;
        }
        const entries = listParkedPollVotes(store);
        const parked = entries.filter((entry) => entry.state === 'parked');
        const resolved = entries.filter((entry) => entry.state === 'resolved');
        const dropped = entries.filter((entry) => entry.state === 'dropped-before-add-option');
        const lines = [
            'Vote poll terparkir (add-option belum dikenal saat vote masuk):',
            `- masih terparkir: ${parked.length}, teresolusi: ${resolved.length}, dibuang (vote sebelum add-option): ${dropped.length}`,
            `- recheck kali ini mengubah: ${changed}`,
        ];
        for (const entry of entries.slice(-10).reverse()) {
            lines.push(`- ${entry.state} poll ${String(entry.pollId).slice(0, 8)} dari ${entry.voter ?? '-'}: belum dikenal ${entry.unresolvedHashes.length} hash, dikenal [${(entry.resolvedNames ?? []).join(', ')}]`);
        }
        if (!entries.length) {
            lines.push('Belum ada vote terparkir tercatat.');
        }
        lines.push('Bookkeeping saja: vote tidak di-emit ulang dan tidak dihitung dua kali.');
        await m.reply(lines.join('\n'));
    },
};
