/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { EPHEMERAL_DURATIONS } from '../../lib/group-admin.js';

export async function runEphemeral(m, { suki, prefix, args }) {
    const key = args[0]?.toLowerCase();
    const duration = key !== undefined && Object.hasOwn(EPHEMERAL_DURATIONS, key)
        ? EPHEMERAL_DURATIONS[key]
        : undefined;
    if (duration === undefined) {
        await m.reply(`Cara pakai: ${prefix}ephemeral off/24h/7d/90d`);
        return;
    }
    await suki.groupToggleEphemeral(m.chat, duration);
    await m.reply(duration === 0 ? 'Pesan fana dimatikan.' : `Pesan fana diatur ke ${key}.`);
}

export default {
    name: 'ephemeral',
    description: 'Atur pesan menghilang otomatis (off/24h/7d/90d).',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,
    run: runEphemeral,
};
