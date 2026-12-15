/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { runParticipantCommand } from '../../lib/group-admin.js';

export async function runAdd(m, ctx) {
    await runParticipantCommand(m, ctx, {
        action: 'add',
        verb: 'Menambahkan',
        usage: `Cara pakai: ${ctx.prefix}add [@orang | nomor | reply pesan]`,
    });
}

export default {
    name: 'add',
    description: 'Tambahkan satu anggota ke grup.',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,
    run: runAdd,
};
