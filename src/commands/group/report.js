/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { adminReportsEnabled, isAdminReportsRefusedError, reportMessageToAdmins } from '../../lib/admin-reports.js';
import { botCreatedParent } from '../../lib/addon-send.js';

export async function runReport(m, { suki, store, prefix = '.' }) {
    const messageId = m.quoted?.key?.id;
    if (!messageId) {
        await m.reply(`Balas pesan yang mau dilaporkan dengan ${prefix}report.`);
        return;
    }
    const commandPattern = new RegExp(
        `^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(report|lapor)\\b`,
        'i',
    );
    if (messageId === m.key?.id || commandPattern.test(m.quoted.text ?? '')) {
        await m.reply(`Itu pesan command-nya sendiri. Balas pesan targetnya dengan ${prefix}report.`);
        return;
    }
    if (botCreatedParent(suki, store, m.quoted)) {
        await m.reply('Itu pesan bot sendiri, tidak perlu dilaporkan.');
        return;
    }
    const disabled = `Laporan ke admin belum aktif di grup ini. Admin bisa mengaktifkannya dengan ${prefix}adminreports on.`;
    const enabled = await adminReportsEnabled(suki, m.chat).catch(() => undefined);
    if (enabled === false) {
        await m.reply(disabled);
        return;
    }
    try {
        await reportMessageToAdmins(suki, m.chat, messageId);
    } catch (error) {
        if (enabled !== true && isAdminReportsRefusedError(error)) {
            await m.reply(disabled);
            return;
        }
        throw error;
    }
    await m.reply('Pesan dilaporkan ke admin grup.');
}

export default {
    name: 'report',
    aliases: ['lapor'],
    description: 'Laporkan pesan yang dibalas ke admin grup.',
    category: 'group',
    groupOnly: true,
    cooldown: 3000,
    run: runReport,
};
