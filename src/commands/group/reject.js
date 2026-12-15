/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { runRequestCommand } from '../../lib/group-admin.js';

export async function runReject(m, ctx) {
    await runRequestCommand(m, ctx, {
        action: 'reject',
        verb: 'Menolak',
        usage: `Cara pakai: ${ctx.prefix}reject [@orang | nomor | reply pesan]`,
    });
}

export default {
    name: 'reject',
    description: 'Tolak satu permintaan gabung.',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,
    run: runReject,
};
