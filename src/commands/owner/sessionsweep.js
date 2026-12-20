/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { sessionSweepMockSelfTest, sweepEmptySessions } from '../../lib/session-sweep.js';

export default {
    name: 'sessionsweep',
    aliases: ['sweepempty', 'emptysession'],
    description: 'Sweep baris sesi Signal yang terbukti kosong (null/0-byte/string kosong): .sessionsweep dry-run, .sessionsweep apply hapus, .sessionsweep mock self-test (owner saja).',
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
        const action = String(runtime?.args?.[0] ?? '').toLowerCase();
        try {
            if (action === 'mock') {
                const result = await sessionSweepMockSelfTest();
                await m.reply([
                    `Self-test sweep sesi kosong: ${result.ok ? 'lulus' : 'GAGAL'}`,
                    ...result.checks.map((check) => `- ${check}`),
                ].join('\n'));
                return;
            }
            if (action !== '' && action !== 'apply' && action !== 'dry' && action !== 'dry-run') {
                await m.reply(`Pakai ${prefix}sessionsweep (dry-run), ${prefix}sessionsweep apply, atau ${prefix}sessionsweep mock.`);
                return;
            }
            const apply = action === 'apply';
            const ownUsers = [suki.user?.id, suki.user?.lid]
                .filter(Boolean)
                .map((jid) => String(jid).split('@')[0].split(':')[0]);
            const outcome = await sweepEmptySessions({
                keys: suki.authState?.keys,
                apply,
                ownUsers,
            });
            const { counts } = outcome;
            const empty = counts.null + counts.zeroByte + counts.emptyString;
            const lines = [
                `Baris sesi tersimpan: ${counts.total}.`,
                `- terbukti kosong: ${empty} (null ${counts.null}, 0-byte ${counts.zeroByte}, string kosong ${counts.emptyString})`,
                `- dipertahankan: native ${counts.keptNative}, legacy ${counts.keptLegacy}, bentuk lain ${counts.keptOther}`,
            ];
            for (const row of outcome.candidates.slice(0, 20)) {
                lines.push(`- kosong ${row.id} (${row.kind})`);
            }
            if (outcome.candidates.length > 20) {
                lines.push(`...dan ${outcome.candidates.length - 20} lagi.`);
            }
            if (outcome.candidatesTruncated) {
                lines.push('Daftar kandidat dipotong di 1000 baris; hitungan tetap lengkap.');
            }
            lines.push(apply
                ? `Apply: ${outcome.deleted} baris kosong dihapus${outcome.skippedOwn ? `, ${outcome.skippedOwn} milik bot dilewati` : ''}${outcome.skippedChanged ? `, ${outcome.skippedChanged} berubah jadi sesi hidup dilewati` : ''}${outcome.capped ? ', dibatasi 100 per apply' : ''}.`
                : `Dry-run, tidak ada yang dihapus. Hapus hanya baris terbukti kosong dengan ${prefix}sessionsweep apply.`);
            lines.push('Sesi native, legacy, dan bentuk lain tidak pernah disentuh sweep ini; baris korup struktural urusan .devmaint clean.');
            await m.reply(lines.join('\n'));
        } catch (error) {
            await m.reply(`Gagal sweep sesi kosong: ${error?.message ?? error}`);
        }
    },
};
