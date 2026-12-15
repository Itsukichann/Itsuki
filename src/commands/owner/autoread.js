/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { isAutoreadEnabled, setAutoreadEnabled } from '../../lib/autoread.js';

/**
 * Owner-only autoread switch. The state lives in the store, so it
 * survives restarts. With no argument, reports the current state;
 * anything besides on/off reports the usage.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {string[]} [opts.args] - Words after the command.
 * @param {import('../../store/index.js').StoreHandle} [opts.store] - Own store facade.
 * @param {string} [opts.prefix] - Command prefix for the usage line.
 */
export default {
    name: 'autoread',
    aliases: [],
    description: 'Nyalakan atau matikan tanda dibaca otomatis untuk semua pesan masuk (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    async run(m, { args = [], store, prefix = '.' } = {}) {
        const action = String(args[0] ?? '').toLowerCase();
        const state = isAutoreadEnabled(store) ? 'nyala' : 'mati';
        if (action === '') {
            await m.reply(`Auto read saat ini: ${state}.`);
            return;
        }
        if (action !== 'on' && action !== 'off') {
            await m.reply(`Cara pakai: ${prefix}autoread [on|off]\nAuto read saat ini: ${state}.`);
            return;
        }
        const enabled = action === 'on';
        try {
            setAutoreadEnabled(store, enabled);
        } catch {
            await m.reply('Gagal menyimpan pengaturan auto read, coba lagi nanti.');
            return;
        }
        await m.reply(enabled
            ? 'Auto read dinyalakan. Semua pesan masuk akan ditandai sudah dibaca.'
            : 'Auto read dimatikan.');
    },
};
