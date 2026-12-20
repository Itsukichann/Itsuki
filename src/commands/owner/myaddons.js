/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    newsletterMyAddonsMockSelfTest,
    probeNewsletterMyAddons,
} from '../../lib/newsletter-myaddons-reconcile.js';

export default {
    name: 'myaddons',
    aliases: ['nladdons', 'addonsprobe'],
    description: 'Probe rekonsiliasi MyAddOns newsletter dari store lokal (parent cocok/orphan/duplikat), tanpa query server tebakan: .myaddons [jid@newsletter|mock] (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} [runtime.store] - Bot store.
     * @param {string[]} [runtime.args] - Words after the command.
     */
    async run(m, runtime) {
        const arg = String(runtime?.args?.[0] ?? '').trim();
        if (arg.toLowerCase() === 'mock') {
            const result = newsletterMyAddonsMockSelfTest();
            await m.reply([`Self-test rekonsiliasi MyAddOns: ${result.ok ? 'lulus' : 'GAGAL'}`, ...result.checks.map((check) => `- ${check}`)].join('\n'));
            return;
        }
        const jid = arg.endsWith('@newsletter') ? arg : m.chat;
        if (!jid?.endsWith('@newsletter')) {
            await m.reply('Jalankan di chat newsletter, atau beri argumen jid@newsletter. Contoh: .myaddons 123@newsletter');
            return;
        }
        const result = probeNewsletterMyAddons(runtime?.store, jid);
        const kinds = Object.entries(result.byKind)
            .map(([kind, count]) => `${kind}=${count}`)
            .join(', ');
        await m.reply([
            `Rekonsiliasi MyAddOns ${jid}:`,
            `Dipindai: ${result.scanned}, add-on: ${result.addons} (${kinds || 'tidak ada'})`,
            `Parent cocok: ${result.matched}, orphan: ${result.orphanParentMissing}, duplikat: ${result.duplicates}, tanpa server id: ${result.withoutServerId}`,
            result.orphanParentIds.length
                ? `Parent orphan: ${result.orphanParentIds.join(', ')}`
                : 'Tidak ada parent orphan tercatat.',
            result.note,
        ].join('\n'));
    },
};
