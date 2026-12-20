/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    labyrinthEpochMockSelfTest,
    observeLabyrinthEpoch,
} from '../../lib/labyrinth-epoch-observe.js';

export default {
    name: 'labepoch',
    aliases: ['labyrinth', 'epochobs'],
    description: 'Observasi metadata epoch Labyrinth pada pesan yang di-reply, tanpa request ke server: .labepoch [mock] (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} [runtime.store] - Bot store.
     * @param {string[]} [runtime.args] - Words after the command.
     */
    async run(m, runtime) {
        if (String(runtime?.args?.[0] ?? '').toLowerCase() === 'mock') {
            const result = labyrinthEpochMockSelfTest();
            await m.reply([`Self-test epoch Labyrinth: ${result.ok ? 'lulus' : 'GAGAL'}`, ...result.checks.map((check) => `- ${check}`)].join('\n'));
            return;
        }
        let message = m.quoted?.message;
        if (m.quoted?.key?.id && runtime?.store?.getMessage) {
            const stored = runtime.store.getMessage(m.quoted.key);
            if (stored) {
                message = stored?.message ?? stored;
            }
        }
        const result = observeLabyrinthEpoch(message ?? m.message?.message);
        await m.reply([
            `Epoch Labyrinth: ${result.observed ? `teramati, epoch ${result.epoch ?? 'tidak numerik'}` : 'tidak ada metadata Labyrinth/epoch di payload ini'}`,
            ...result.fields.map((field) => `- ${field.path}: ${field.type}${field.bytes ? ` ${field.bytes} byte` : ''}${field.length ? ` len ${field.length}` : ''}`),
            result.note,
        ].join('\n'));
    },
};
