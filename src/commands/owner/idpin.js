/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    acceptIdentity,
    fingerprintIdentity,
    pinIdentity,
    readIdentityPins,
    unpinIdentity,
} from '../../lib/identity-cutoff.js';
import { deviceJids, identityKeysFor, resolveForms } from '../../lib/security-code.js';

const MAX_LISTED = 30;
const IDENTITY_ID = /^\d+(?:_\d+)?\.\d+$/;

function targetJid(m, args) {
    const raw = String(args?.[1] ?? '');
    const digits = raw.replace(/^\+/, '').replace(/[\s-]/g, '');
    if (/^\d{5,15}$/.test(digits)) {
        return `${digits}@s.whatsapp.net`;
    }
    if (raw.includes('@')) {
        return raw;
    }
    if (m.mentions?.[0]) {
        return m.mentions[0];
    }
    if (m.quoted?.key?.participant || m.quoted?.sender) {
        return m.quoted.key.participant ?? m.quoted.sender;
    }
    if (!m.isGroup && (m.chat.endsWith('@s.whatsapp.net') || m.chat.endsWith('@lid'))) {
        return m.chat;
    }
    return null;
}

function identityIdOf(deviceJid) {
    const [userPart, server] = String(deviceJid).split('@');
    const [user, device] = userPart.split(':');
    const domain = { lid: '_1', hosted: '_2', 'hosted.lid': '_3' }[server] ?? '';
    return `${user}${domain}.${device ?? 0}`;
}

async function matchingIds(suki, store, target) {
    const forms = await resolveForms(suki, target).catch(() => ({}));
    const prefixes = [forms.pn, forms.lid, target]
        .filter(Boolean)
        .map((jid) => `${identityIdOf(jid).split('.')[0]}.`);
    return Object.keys(readIdentityPins(store))
        .filter((id) => prefixes.some((prefix) => id.startsWith(prefix)));
}

export default {
    name: 'idpin',
    aliases: ['identitypin', 'idcutoff'],
    description: 'Pin identity key kontak dan cutoff saat berubah: .idpin list | pin <nomor> | unpin <nomor> | accept <nomor> (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} runtime.store - Bot store.
     * @param {string[]} [runtime.args] - Words after the command.
     * @param {string} [runtime.prefix] - Command prefix for the usage text.
     */
    async run(m, runtime) {
        const { suki, store } = runtime;
        const prefix = runtime?.prefix ?? '.';
        const mode = String(runtime?.args?.[0] ?? 'list').toLowerCase();
        if (mode === 'list') {
            const pins = Object.entries(readIdentityPins(store));
            if (pins.length === 0) {
                await m.reply(`Belum ada identity yang ter-pin. Identity pertama yang terlihat ter-pin otomatis, atau pin manual: ${prefix}idpin pin <nomor>.`);
                return;
            }
            const cutoff = pins.filter(([, pin]) => pin.status === 'cutoff');
            const pinned = pins.filter(([, pin]) => pin.status !== 'cutoff');
            const lines = [`Identity ter-pin: ${pinned.length}, cutoff: ${cutoff.length}.`];
            for (const [id, pin] of cutoff.slice(0, MAX_LISTED)) {
                lines.push(`CUTOFF ${id}: pin ${pin.fingerprint ?? '(belum ada)'} -> baru ${pin.pendingFingerprint ?? '-'}`);
            }
            for (const [id, pin] of pinned.slice(0, Math.max(0, MAX_LISTED - cutoff.length))) {
                lines.push(`${id}: ${pin.fingerprint}`);
            }
            if (pins.length > MAX_LISTED) {
                lines.push(`+${pins.length - MAX_LISTED} lagi tidak ditampilkan.`);
            }
            if (cutoff.length > 0) {
                lines.push('', `Kontak cutoff ditolak menerima sender key selektif (.spr) sampai diterima: ${prefix}idpin accept <nomor>. Verifikasi dulu lewat jalur lain.`);
            }
            await m.reply(lines.join('\n'));
            return;
        }
        if (!['pin', 'unpin', 'accept'].includes(mode)) {
            await m.reply(`Pakai ${prefix}idpin list, ${prefix}idpin pin <nomor>, ${prefix}idpin unpin <nomor>, atau ${prefix}idpin accept <nomor>.`);
            return;
        }
        const rawTarget = String(runtime?.args?.[1] ?? '');
        if ((mode === 'unpin' || mode === 'accept') && IDENTITY_ID.test(rawTarget)) {
            const done = mode === 'unpin'
                ? unpinIdentity(store, rawTarget)
                : acceptIdentity(store, rawTarget);
            await m.reply(done
                ? (mode === 'unpin'
                    ? `Pin identity ${rawTarget} dihapus.`
                    : `Identity baru ${rawTarget} diterima dan ter-pin: ${done.fingerprint}.`)
                : `Tidak ada ${mode === 'unpin' ? 'pin' : 'cutoff pending'} untuk ${rawTarget}.`);
            return;
        }
        const target = targetJid(m, runtime?.args);
        if (!target) {
            await m.reply(`Pakai ${prefix}idpin ${mode} <nomor>, mention kontaknya, balas pesan kontak, atau jalankan di DM kontak.`);
            return;
        }
        if (mode === 'pin') {
            const forms = await resolveForms(suki, target).catch(() => ({}));
            const wire = forms.lid ?? forms.pn ?? target;
            const devices = await deviceJids(suki, wire).catch(() => [wire]);
            const keys = await identityKeysFor(suki, devices).catch(() => []);
            let pinned = 0;
            devices.forEach((deviceJid, index) => {
                if (keys[index] && pinIdentity(store, identityIdOf(deviceJid), fingerprintIdentity(keys[index]))) {
                    pinned += 1;
                }
            });
            await m.reply(pinned > 0
                ? `Identity ${target} ter-pin untuk ${pinned} device. Kalau identity-nya berubah, kontak itu kena cutoff sampai kamu accept.`
                : 'Identity key kontak itu belum ada di store; kirim pesan dulu ke kontak itu, lalu coba lagi.');
            return;
        }
        const ids = await matchingIds(suki, store, target);
        let done = 0;
        for (const id of ids) {
            if (mode === 'unpin' ? unpinIdentity(store, id) : acceptIdentity(store, id)) {
                done += 1;
            }
        }
        await m.reply(done > 0
            ? (mode === 'unpin'
                ? `Pin identity ${target} dihapus (${done} device).`
                : `Identity baru ${target} diterima dan ter-pin (${done} device). Cutoff selesai.`)
            : `Tidak ada ${mode === 'unpin' ? 'pin' : 'cutoff pending'} untuk ${target}.`);
    },
};
