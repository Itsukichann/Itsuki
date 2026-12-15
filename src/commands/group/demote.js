/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { runParticipantCommand } from '../../lib/group-admin.js';

export async function runDemote(m, ctx) {
    await runParticipantCommand(m, ctx, {
        action: 'demote',
        verb: 'Menurunkan',
        usage: `Cara pakai: ${ctx.prefix}demote [@orang | nomor | reply pesan]`,
    });
}

export default {
    name: 'demote',
    description: 'Turunkan satu admin grup menjadi anggota biasa.',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,
    run: runDemote,
};
