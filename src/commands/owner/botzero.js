/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { botDeviceZeroCleanupDryRun } from '../../lib/bot-device-zero-cleanup.js';

export default {
    name: 'botzero',
    aliases: ['botclean0'],
    description: 'Audit cleanup sesi @bot device 0, dry-run saja: .botzero (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     */
    async run(m, runtime) {
        const outcome = await botDeviceZeroCleanupDryRun(runtime.suki?.authState?.keys);
        const lines = [
            'Cleanup @bot device 0 (dry-run saja, tidak ada yang dihapus):',
            `- total baris device 0: ${outcome.deviceZeroTotal}`,
        ];
        for (const [type, counts] of Object.entries(outcome.perType)) {
            lines.push(`- ${type}: ${counts.deviceZero} device-0 dari ${counts.bot} baris @bot (${counts.total} total)`);
        }
        for (const [shape, count] of Object.entries(outcome.shapes)) {
            lines.push(`- bentuk ${shape}: ${count}`);
        }
        lines.push(...outcome.examples.map((entry) => `- contoh ${entry}`));
        lines.push('Purge asli menunggu bentuk alamat @bot terbukti live; perintah ini tidak punya jalur apply.');
        await m.reply(lines.join('\n'));
    },
};
