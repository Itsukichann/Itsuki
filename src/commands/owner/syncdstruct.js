/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { SYNCD_COLLECTIONS } from '../../lib/syncd-mutation-health.js';
import { observeSyncdStructure } from '../../lib/syncd-structural-observe.js';

export default {
    name: 'syncdstruct',
    aliases: ['syncdstructure'],
    description: 'Validasi struktur syncd di luar .syncdhealth: pasangan indexMac, urutan versi patch, allowlist action, timestamp (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 30000,
    async run(m, runtime) {
        const arg = String(runtime?.args?.[0] ?? '').toLowerCase();
        const collections = !arg || arg === 'all'
            ? SYNCD_COLLECTIONS
            : SYNCD_COLLECTIONS.filter((name) => name === arg);
        if (!collections.length) {
            await m.reply(`Collection tidak dikenal. Pilihan: ${SYNCD_COLLECTIONS.join(', ')}, atau all.`);
            return;
        }
        const lines = ['Struktur syncd (capture-only, tidak di-apply, tidak fatal):'];
        for (const collection of collections) {
            const report = await observeSyncdStructure(runtime.suki, collection);
            lines.push('', `*${collection}*`);
            if (report.absent) {
                lines.push('- tidak ada respons collection');
                continue;
            }
            if (report.error && !report.decoded.decoded) {
                lines.push(`- gagal decode: ${report.error}${report.missingKey ? ' (kunci hilang; .syncdkey)' : ''}`);
                continue;
            }
            lines.push(`- snapshot ${report.snapshot.records} record, patch ${report.patchRecords.records} mutasi, terdekode ${report.decoded.decoded}`);
            lines.push(`- pasangan indexMac sama-operasi: snapshot ${report.snapshotPairs.sameOperation.length}, patch ${report.patchPairs.sameOperation.length}; lintas-operasi SET+REMOVE: snapshot ${report.snapshotPairs.crossOperation.length}, patch ${report.patchPairs.crossOperation.length}`);
            lines.push(`- versi patch [${report.patchSequence.versions.join(', ')}] dari snapshot ${report.patchSequence.snapshotVersion ?? '-'}: ${report.patchSequence.monotonic ? 'berurutan' : report.patchSequence.issues.join('; ')}`);
            const unknown = Object.entries(report.decoded.unknownActions);
            lines.push(`- action dikenal ${Object.keys(report.decoded.knownActions).length} jenis, di luar allowlist WA Web: ${unknown.map(([name, count]) => `${name} ${count}`).join(', ') || 'tidak ada'}`);
            lines.push(`- action tanpa value ${report.decoded.missingValue}, tanpa timestamp ${report.decoded.missingTimestamp}, timestamp tidak aman ${report.decoded.unsafeTimestamp}, nol ${report.decoded.zeroTimestamp}, masa depan ${report.decoded.futureTimestamp}`);
            for (const issue of [...report.snapshot.issues, ...report.patchRecords.issues].slice(0, 5)) {
                lines.push(`  masalah: ${issue}`);
            }
            for (const error of report.patchErrors.slice(0, 3)) {
                lines.push(`  patch error: ${error}`);
            }
        }
        await m.reply(lines.join('\n'));
    },
};
