/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { fetchAbProps, getAbProp, searchAbPropNames } from '../../lib/abprops.js';

export default {
    name: 'abprops',
    aliases: ['abp'],
    description: 'Check WhatsApp AB props gating for this account',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {string} [runtime.text] - Command text after the command name.
     */
    async run(m, runtime) {
        const text = (runtime?.text ?? '').trim();
        if (!text) {
            const result = await fetchAbProps(runtime.suki);
            await m.reply(`AB props: ${result.props.size} config, hash ${result.hash}, refresh_id ${result.refreshId}. Ketik .abprops <kata kunci> untuk mencari config.`);
            return;
        }
        const names = searchAbPropNames(text).slice(0, 20);
        if (names.length === 0) {
            await m.reply(`Tidak ada config AB props yang cocok dengan "${text}".`);
            return;
        }
        const lines = [];
        for (const name of names) {
            lines.push(`${name} = ${await getAbProp(runtime.suki, name) ?? '(tidak ada)'}`);
        }
        await m.reply(lines.join('\n'));
    },
};
