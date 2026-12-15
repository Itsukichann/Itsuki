/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { runParticipantCommand } from '../../lib/group-admin.js';

export async function runPromote(m, ctx) {
    await runParticipantCommand(m, ctx, {
        action: 'promote',
        verb: 'Menaikkan',
        usage: `Cara pakai: ${ctx.prefix}promote [@orang | nomor | reply pesan]`,
    });
}

export default {
    name: 'promote',
    description: 'Naikkan satu anggota menjadi admin grup.',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,
    run: runPromote,
};
