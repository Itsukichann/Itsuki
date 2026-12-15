/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { runParticipantCommand } from '../../lib/group-admin.js';

export async function runKick(m, ctx) {
    await runParticipantCommand(m, ctx, {
        action: 'remove',
        verb: 'Mengeluarkan',
        usage: `Cara pakai: ${ctx.prefix}kick [@orang | nomor | reply pesan]`,
    });
}

export default {
    name: 'kick',
    description: 'Keluarkan satu anggota dari grup.',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,
    run: runKick,
};
