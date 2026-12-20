/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    WASA_COLLECTIONS,
    assessWasaRecovery,
    listWasaObservations,
    observeWasaRootSecret,
    recordWasaObservations,
    wasaMockSelfTest,
} from '../../lib/wasa-observe.js';

/**
 * @param {object} field - Field shape metadata.
 * @returns {string} One-line field description, no values.
 */
function formatField(field) {
    if (field.type === 'bytes') {
        return `${field.name}: bytes ${field.bytes}`;
    }
    if (field.type === 'string') {
        return `${field.name}: string len ${field.length}`;
    }
    if (field.type === 'array') {
        return `${field.name}: array ${field.count}`;
    }
    if (field.type === 'object' && field.fields?.length) {
        return `${field.name}: { ${field.fields.map(formatField).join(', ')} }`;
    }
    return `${field.name}: ${field.type}`;
}

/**
 * @param {object} sighting - Sighting metadata.
 * @returns {string[]} Reply lines for one sighting.
 */
function formatSighting(sighting) {
    const lines = [
        `- ${sighting.collection ?? '?'}: operasi ${sighting.operation}, deteksi via ${sighting.detectedBy}, index arity ${sighting.indexArity}${sighting.timestamp ? `, timestamp ${sighting.timestamp}` : ''}`,
    ];
    if (sighting.valueFields?.length) {
        lines.push(`  field: ${sighting.valueFields.map(formatField).join('; ')}`);
    } else {
        lines.push('  field value: tidak ada yang dikenal proto (hanya index yang terbaca)');
    }
    return lines;
}

export default {
    name: 'wasa',
    aliases: ['wasaroot', 'rootsecret'],
    description: 'Observasi pasif action syncd wasa_root_secret dari snapshot segar, metadata saja tanpa nilai secret: .wasa [collection|all|history|mock] (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 30000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} runtime.store - Bot store.
     * @param {string[]} [runtime.args] - Words after the command.
     */
    async run(m, runtime) {
        const arg = String(runtime?.args?.[0] ?? '').toLowerCase();
        try {
            if (arg === 'mock') {
                const result = wasaMockSelfTest();
                await m.reply([
                    `Self-test observasi WASA: ${result.ok ? 'lulus' : 'GAGAL'}`,
                    ...result.checks.map((check) => `- ${check}`),
                ].join('\n'));
                return;
            }
            if (arg === 'history') {
                const entries = listWasaObservations(runtime.store);
                if (!entries.length) {
                    await m.reply('Belum ada sighting wasa_root_secret tercatat. Jalankan .wasa untuk memindai snapshot segar.');
                    return;
                }
                const lines = [`Sighting wasa_root_secret tercatat: ${entries.length} (terbaru dulu, metadata saja).`];
                for (const entry of entries.slice(0, 10)) {
                    lines.push(...formatSighting(entry));
                }
                await m.reply(lines.join('\n'));
                return;
            }
            const collections = !arg || arg === 'all'
                ? WASA_COLLECTIONS
                : WASA_COLLECTIONS.filter((name) => name === arg);
            if (!collections.length) {
                await m.reply(`Collection tidak dikenal. Pilihan: ${WASA_COLLECTIONS.join(', ')}, all, history, atau mock.`);
                return;
            }
            const reports = await observeWasaRootSecret(runtime.suki, collections);
            const sightings = reports.flatMap((report) => report.sightings);
            const recorded = recordWasaObservations(runtime.store, sightings);
            const lines = ['Observasi wasa_root_secret (snapshot segar, capture-only, tidak di-apply):'];
            for (const report of reports) {
                if (report.absent) {
                    lines.push(`- ${report.collection}: tidak ada respons collection`);
                    continue;
                }
                if (report.error) {
                    lines.push(`- ${report.collection}: gagal${report.missingKey ? ' (kunci app-state hilang; .syncdkey meminta ulang ke HP)' : ''}: ${report.error}`);
                    continue;
                }
                lines.push(`- ${report.collection}: ${report.decoded} mutasi terdekode, sighting ${report.sightings.length}${report.hasMorePatches ? ', masih ada patch lanjutan' : ''}`);
            }
            for (const sighting of sightings.slice(0, 10)) {
                lines.push(...formatSighting(sighting));
            }
            if (sightings.length > 10) {
                lines.push(`...dan ${sightings.length - 10} sighting lagi.`);
            }
            if (!sightings.length) {
                lines.push('Tidak ada wasa_root_secret di snapshot ini; nol berarti action itu belum sampai ke companion ini, atau sudah ter-apply sebelum snapshot.');
            } else if (recorded) {
                lines.push(`${recorded} sighting dicatat (metadata saja), lihat .wasa history.`);
            }
            const verdict = assessWasaRecovery(sightings[0]);
            lines.push(`Recovery msmsg: ${verdict.recovery}. ${verdict.reasons[0]}.`);
            lines.push('Nilai secret tidak pernah disimpan, dicatat di log, atau ditampilkan; hanya nama field, tipe, dan panjang.');
            await m.reply(lines.join('\n'));
        } catch (error) {
            await m.reply(`Gagal observasi WASA: ${error?.message ?? error}`);
        }
    },
};
