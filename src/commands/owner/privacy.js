/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { PRIVACY_CATEGORIES, fetchPrivacy, updatePrivacy } from '../../lib/privacy.js';

/**
 * @param {string} prefix - Command prefix.
 * @returns {string} Usage text listing every category and its values.
 */
function usage(prefix) {
    const lines = [
        `Cara pakai: ${prefix}privacy`,
        `Ubah: ${prefix}privacy <kategori> <nilai>`,
        '',
    ];
    for (const [name, entry] of Object.entries(PRIVACY_CATEGORIES)) {
        lines.push(`${name} (${entry.label}): ${entry.values.join(' | ')}`);
    }
    lines.push('', 'contact_blacklist hanya memilih modenya; daftar pengecualiannya tidak bisa diubah dari sini.');
    return lines.join('\n');
}

export default {
    name: 'privacy',
    aliases: [],
    description: 'Lihat atau ubah privasi akun: .privacy [last|online|profile|status|groupadd|readreceipts|calladd|messages <nilai>] (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {string[]} [runtime.args] - Words after the command.
     * @param {string} [runtime.prefix] - Command prefix for the usage text.
     */
    async run(m, runtime) {
        const prefix = runtime?.prefix ?? '.';
        const args = (runtime?.args ?? []).map((arg) => String(arg).toLowerCase());
        if (args.length === 0) {
            let settings;
            try {
                settings = await fetchPrivacy(runtime.suki);
            } catch {
                await m.reply('Gagal mengambil pengaturan privasi, coba lagi nanti.');
                return;
            }
            const lines = ['*Privasi akun*'];
            for (const [name, entry] of Object.entries(PRIVACY_CATEGORIES)) {
                lines.push(`${name} (${entry.label}): ${settings[name] ?? '(tidak ada)'}`);
            }
            const extra = Object.keys(settings).filter((name) => !(name in PRIVACY_CATEGORIES));
            for (const name of extra) {
                lines.push(`${name}: ${settings[name]}`);
            }
            lines.push('', `Ubah: ${prefix}privacy <kategori> <nilai>`);
            await m.reply(lines.join('\n'));
            return;
        }
        const [category, value] = args;
        const entry = PRIVACY_CATEGORIES[category];
        if (args.length !== 2 || !entry || !entry.values.includes(value)) {
            await m.reply(usage(prefix));
            return;
        }
        let current;
        try {
            current = await updatePrivacy(runtime.suki, category, value);
        } catch {
            await m.reply(`Gagal mengubah privasi ${category} ke ${value}, coba lagi nanti.`);
            return;
        }
        await m.reply(current === value
            ? `Privasi ${category} (${entry.label}) sekarang: ${current}.`
            : `Privasi ${category} (${entry.label}) diminta ${value}, server melaporkan: ${current ?? '(tidak ada)'}.`);
    },
};
