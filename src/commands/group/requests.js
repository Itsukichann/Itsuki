/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { userPart } from '../../lib/group-admin.js';

export async function runRequests(m, { suki }) {
    const list = await suki.groupRequestParticipantsList(m.chat);
    if (!Array.isArray(list) || list.length === 0) {
        await m.reply('Tidak ada permintaan gabung.');
        return;
    }
    const lines = list.map((entry) => userPart(entry?.jid ?? Object.values(entry ?? {})[0]));
    await m.reply(`Permintaan gabung (${list.length}):\n${lines.map((line) => `- ${line}`).join('\n')}`);
}

export default {
    name: 'requests',
    description: 'Daftar permintaan gabung yang menunggu.',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,
    run: runRequests,
};
