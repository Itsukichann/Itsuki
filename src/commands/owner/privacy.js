/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    PRIVACY_CATEGORIES,
    PRIVACY_EXCEPTION_CATEGORIES,
    fetchPrivacy,
    fetchPrivacyExceptions,
    updatePrivacy,
    updatePrivacyExceptions,
} from '../../lib/privacy.js';

/**
 * @param {string} prefix - Command prefix.
 * @returns {string} Usage text listing every category and its values.
 */
function usage(prefix) {
    const lines = [
        `Cara pakai: ${prefix}privacy`,
        `Ubah: ${prefix}privacy <kategori> <nilai>`,
        `Pengecualian: ${prefix}privacy <kategori> list|add|remove <nomor/@mention>`,
        '',
    ];
    for (const [name, entry] of Object.entries(PRIVACY_CATEGORIES)) {
        lines.push(`${name} (${entry.label}): ${entry.values.join(' | ')}`);
    }
    lines.push(
        '',
        `Daftar pengecualian contact_blacklist bisa diubah untuk: ${PRIVACY_EXCEPTION_CATEGORIES.join(', ')} (about = status).`,
        'Menambah pengecualian sekaligus mengaktifkan mode contact_blacklist.',
    );
    return lines.join('\n');
}

/**
 * @param {object} user - Parsed exception list user.
 * @returns {string} Display form, number when known.
 */
function displayUser(user) {
    if (user.pnJid) {
        return user.pnJid.split('@')[0];
    }
    return user.username ? `@${user.username}` : user.jid;
}

/**
 * Collect target JIDs from number/JID arguments, mentions, or
 * the quoted message sender, in that order.
 *
 * @param {object} m - Message context.
 * @param {string[]} words - Words after add/remove.
 * @returns {string[]} Target user JIDs.
 */
function collectTargets(m, words) {
    const targets = [];
    for (const word of words) {
        const digits = word.replace(/^\+/, '').replace(/[\s-]/g, '');
        if (/^\d{5,15}$/.test(digits)) {
            targets.push(`${digits}@s.whatsapp.net`);
        } else if (/^[\d.]+@(s\.whatsapp\.net|lid)$/.test(word)) {
            targets.push(word);
        }
    }
    if (targets.length === 0 && m.mentions?.length) {
        targets.push(...m.mentions);
    }
    if (targets.length === 0 && m.quoted?.key?.participant) {
        targets.push(m.quoted.key.participant);
    }
    return [...new Set(targets)];
}

export default {
    name: 'privacy',
    aliases: [],
    description: 'Lihat atau ubah privasi akun dan daftar pengecualian contact_blacklist: .privacy [kategori nilai|kategori list|add|remove nomor] (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} [runtime.store] - Bot store.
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
            lines.push(`Pengecualian: ${prefix}privacy <kategori> list|add|remove <nomor>`);
            await m.reply(lines.join('\n'));
            return;
        }
        const category = args[0] === 'about' ? 'status' : args[0];
        const entry = PRIVACY_CATEGORIES[category];
        const action = args[1];
        if (entry && ['list', 'add', 'remove'].includes(action)) {
            if (!PRIVACY_EXCEPTION_CATEGORIES.includes(category)) {
                await m.reply(`Kategori ${category} tidak punya daftar pengecualian. Yang bisa: ${PRIVACY_EXCEPTION_CATEGORIES.join(', ')}.`);
                return;
            }
            if (action === 'list') {
                let list;
                try {
                    list = await fetchPrivacyExceptions(runtime.suki, category);
                } catch {
                    await m.reply(`Gagal mengambil daftar pengecualian ${category}, coba lagi nanti.`);
                    return;
                }
                const lines = [`*Pengecualian ${category} (${entry.label})*`];
                if (list.users.length === 0) {
                    lines.push('(kosong)');
                } else {
                    for (const user of list.users) {
                        lines.push(`- ${displayUser(user)}`);
                    }
                }
                await m.reply(lines.join('\n'));
                return;
            }
            const targets = collectTargets(m, args.slice(2));
            if (targets.length === 0) {
                await m.reply(`Sebutkan nomornya: ${prefix}privacy ${category} ${action} <nomor>, atau @mention/balas pesan orangnya.`);
                return;
            }
            let list;
            try {
                list = await updatePrivacyExceptions(runtime.suki, runtime.store, category, action, targets);
            } catch (error) {
                const message = String(error?.message ?? '');
                const code = message.match(/privacy-exception-error-(\S+)/)?.[1];
                await m.reply(message.includes('unresolved')
                    ? 'Nomor itu belum dikenal bot (pemetaan LID-nya belum ada), jadi belum bisa dimasukkan daftar. Coba setelah orangnya pernah chat/terlihat di grup.'
                    : `Gagal mengubah daftar pengecualian ${category}${code ? ` (kode ${code})` : ''}, coba lagi nanti.`);
                return;
            }
            const names = list.users.map(displayUser).join(', ') || '(kosong)';
            await m.reply(action === 'add'
                ? `Ditambahkan ke pengecualian ${category} (${entry.label}), mode contact_blacklist aktif. Isi daftar: ${names}.`
                : `Dihapus dari pengecualian ${category} (${entry.label}). Isi daftar: ${names}.`);
            return;
        }
        const value = action;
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
