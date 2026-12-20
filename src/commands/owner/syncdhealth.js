/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { SYNCD_COLLECTIONS, checkSyncdHealth } from '../../lib/syncd-mutation-health.js';

export default {
    name: 'syncdhealth',
    aliases: ['syncdmutations', 'lthash'],
    description: 'Kesehatan mutasi syncd + LT hash per collection (validasi struktur, duplikat index/versi patch, snapshot MAC), read-only capture-only: .syncdhealth [collection|all] (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 30000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     */
    async run(m, runtime) {
        const arg = String(runtime?.args?.[0] ?? '').toLowerCase();
        const collections = !arg || arg === 'all'
            ? SYNCD_COLLECTIONS
            : SYNCD_COLLECTIONS.filter((name) => name === arg);
        if (!collections.length) {
            await m.reply(`Collection tidak dikenal. Pilihan: ${SYNCD_COLLECTIONS.join(', ')}, atau all.`);
            return;
        }
        const reports = await checkSyncdHealth(runtime.suki, collections);
        const lines = ['Kesehatan syncd (snapshot segar, capture-only, tidak di-apply):'];
        for (const report of reports) {
            lines.push('', `*${report.collection}*`);
            if (report.absent) {
                lines.push('- tidak ada respons collection');
                continue;
            }
            if (report.error && !report.structural) {
                lines.push(`- gagal: ${report.error}`);
                continue;
            }
            const structural = report.structural;
            lines.push(`- snapshot versi ${report.snapshotVersion ?? '-'}: ${structural.records} record (SET ${structural.setCount}, REMOVE ${structural.removeCount}), ${structural.distinctKeyIds} keyId`);
            lines.push(`- terdekode ${report.decoded} index unik, terlewat ${report.skipped} (MAC/decrypt gagal atau duplikat index)`);
            lines.push(`- LT hash ${report.ltHashBytes} byte [${report.ltHashFingerprint ?? '-'}], snapshot MAC: ${report.snapshotMacVerdict}`);
            if (report.missingKey) {
                lines.push('- kunci app-state hilang; .syncdkey meminta ulang ke HP');
            }
            if (structural.duplicates.length) {
                lines.push(`- duplikat index dalam snapshot: ${structural.duplicates.length} (WA Web mencatat, tidak fatal)`);
            }
            for (const issue of structural.issues.slice(0, 5)) {
                lines.push(`  masalah: ${issue}`);
            }
            if (report.actionIssueCount) {
                lines.push(`- action tanpa value/timestamp: ${report.actionIssueCount}`);
            }
            if (report.patchVersions.duplicates.length) {
                lines.push(`- versi patch duplikat: ${report.patchVersions.duplicates.join(', ')} (fatal di WA Web)`);
            }
            for (const patch of report.patches ?? []) {
                lines.push(`- patch v${patch.version ?? '?'}: ${patch.records} record, terdekode ${patch.decoded}${patch.duplicates ? `, duplikat index ${patch.duplicates} (fatal di WA Web)` : ''}${patch.error ? `, gagal: ${patch.error}` : ''}`);
            }
            if (report.hasMorePatches) {
                lines.push('- server menandai masih ada patch lanjutan (has_more_patches)');
            }
            const topActions = (report.actions ?? []).slice(0, 6)
                .map(([name, count]) => `${name}×${count}`)
                .join(', ');
            if (topActions) {
                lines.push(`- action teratas: ${topActions}`);
            }
            if (report.error) {
                lines.push(`- catatan: ${report.error}`);
            }
        }
        lines.push('', 'Read-only: tidak ada mutasi di-apply, versi/LT hash tidak disimpan, nilai record dan MAC tidak ditampilkan.');
        await m.reply(lines.join('\n'));
    },
};
