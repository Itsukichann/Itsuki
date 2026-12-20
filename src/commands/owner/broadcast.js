/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    deleteBroadcastList,
    readBroadcastLists,
    saveBroadcastList,
    sendBroadcast,
} from '../../lib/broadcast-list.js';

function parseRecipients(text) {
    return String(text ?? '')
        .split(/[\s,]+/)
        .map((entry) => entry.replace(/^\+/, '').replace(/\D/g, ''))
        .filter((entry) => /^\d{5,15}$/.test(entry))
        .map((entry) => `${entry}@s.whatsapp.net`);
}

export default {
    name: 'broadcast',
    aliases: ['bclist'],
    description: 'Broadcast list sender-key: .broadcast list | set <nama> <listJid> <nomor,nomor> | del <nama> | send <nama> <teks> (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const [sub, name, ...rest] = runtime?.args ?? [];
        const store = runtime?.store;
        if (!sub || sub === 'list') {
            const lists = readBroadcastLists(store);
            const names = Object.keys(lists);
            await m.reply(names.length
                ? ['Daftar broadcast:', ...names.map((entry) => `- ${entry}: ${lists[entry].jid} (${lists[entry].recipients.length} penerima)`)].join('\n')
                : 'Belum ada daftar broadcast. Buat daftarnya dulu di HP, lalu daftarkan: .broadcast set <nama> <listJid> <nomor,nomor>');
            return;
        }
        if (sub === 'set') {
            const jid = rest[0];
            const recipients = parseRecipients(rest.slice(1).join(' '));
            if (!name || !/^[^\s@]+@broadcast$/.test(jid ?? '') || jid === 'status@broadcast' || recipients.length === 0) {
                await m.reply('Format: .broadcast set <nama> <listId@broadcast> <nomor,nomor>');
                return;
            }
            saveBroadcastList(store, name, jid, recipients);
            await m.reply(`Daftar broadcast "${name}" tersimpan: ${jid}, ${recipients.length} penerima.`);
            return;
        }
        if (sub === 'del' || sub === 'delete') {
            await m.reply(deleteBroadcastList(store, name)
                ? `Daftar broadcast "${name}" dihapus dari registry bot.`
                : `Daftar broadcast "${name}" tidak ada.`);
            return;
        }
        if (sub === 'send') {
            const text = rest.join(' ').trim();
            if (!name || !text) {
                await m.reply('Format: .broadcast send <nama> <teks>');
                return;
            }
            const result = await sendBroadcast({
                suki: runtime.suki,
                store,
                keys: runtime.suki.authState?.keys,
                name,
                text,
            });
            await m.reply(`Broadcast "${name}" terkirim ke ${result.recipients} penerima${result.rotated ? ' (audience berubah, sender key dirotasi)' : ''}.`);
            return;
        }
        await m.reply('Subcommand: list | set <nama> <listJid> <nomor,nomor> | del <nama> | send <nama> <teks>');
    },
};
