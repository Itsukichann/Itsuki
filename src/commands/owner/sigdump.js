/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    dumpSignalDbRedacted,
    signalDbDumpMockSelfTest,
} from '../../lib/signal-db-redacted-dump.js';

/**
 * @param {object} node - Redacted structure node.
 * @param {string} label - Line label.
 * @param {number} depth - Indent depth.
 * @returns {string[]} Flattened redacted lines.
 */
function flatten(node, label, depth) {
    const pad = '  '.repeat(depth);
    if (!node || typeof node !== 'object') {
        return [`${pad}${label}: ?`];
    }
    if (node.type === 'object' && node.fields) {
        const lines = [`${pad}${label}:`];
        for (const [key, child] of Object.entries(node.fields)) {
            lines.push(...flatten(child, key, depth + 1));
        }
        return lines;
    }
    const detail = node.type === 'bytes'
        ? `bytes ${node.bytes}`
        : node.type === 'string'
            ? `string len ${node.length}`
            : node.type === 'array'
                ? `array ${node.count}`
                : node.type === 'id'
                    ? `id ${node.value}`
                    : node.type;
    return [`${pad}${label}: ${detail}`];
}

export default {
    name: 'sigdump',
    aliases: ['signaldb', 'sigdb'],
    description: 'Dump struktur Signal DB ter-redaksi (nama field, tipe, panjang, count saja; tanpa nilai secret): .sigdump [mock] (owner saja).',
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
     */
    async run(m, runtime) {
        if (String(runtime?.args?.[0] ?? '').toLowerCase() === 'mock') {
            const result = signalDbDumpMockSelfTest();
            await m.reply([`Self-test dump Signal ter-redaksi: ${result.ok ? 'lulus' : 'GAGAL'}`, ...result.checks.map((check) => `- ${check}`)].join('\n'));
            return;
        }
        const dump = dumpSignalDbRedacted(runtime?.suki);
        const lines = [
            'Dump Signal DB (ter-redaksi):',
            ...flatten(dump.creds, 'creds', 0),
            `keyStore: ${dump.keyStore.type}, method: ${(dump.keyStore.methods ?? []).join(', ') || '-'}`,
            dump.note,
        ];
        await m.reply(lines.slice(0, 80).join('\n'));
    },
};
