/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { runRequestCommand } from '../../lib/group-admin.js';

export async function runApprove(m, ctx) {
    await runRequestCommand(m, ctx, {
        action: 'approve',
        verb: 'Menyetujui',
        usage: `Cara pakai: ${ctx.prefix}approve [@orang | nomor | reply pesan]`,
    });
}

export default {
    name: 'approve',
    description: 'Setujui satu permintaan gabung.',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,
    run: runApprove,
};
