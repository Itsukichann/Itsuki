/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    forgetSenderKeyRecord,
    isSenderKeyChat,
    readSenderKeyRecords,
    resolveSenderKeyId,
    summarizeSenderKeyRecords,
    syncFromMemory,
} from '../../lib/sender-key-record.js';

const MAX_CHATS_SHOWN = 15;
const MAX_STALE_SHOWN = 10;

function broadcastJids(store) {
    try {
        const lists = JSON.parse(store?.getSetting?.('broadcast-lists') || '{}');
        return Object.values(lists).map((list) => list?.jid).filter(isSenderKeyChat);
    } catch {
        return [];
    }
}

function formatTime(at) {
    return at ? new Date(at).toISOString().slice(0, 16).replace('T', ' ') : '-';
}

export default {
    name: 'skrecord',
    aliases: ['skdist', 'senderkeyrecord'],
    description: 'Catatan distribusi sender key (SKDM) per grup/status/broadcast: holder, unacked, dan holder basi. .skrecord, .skrecord stale, .skrecord forget (owner saja).',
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
        const mode = String(runtime?.args?.[0] ?? '').toLowerCase();
        if (mode === 'forget') {
            const target = isSenderKeyChat(runtime?.args?.[1])
                ? runtime.args[1]
                : (isSenderKeyChat(m.chat) ? m.chat : null);
            if (!target) {
                await m.reply(`Jalankan di grup, atau ${prefix}skrecord forget <jid grup/status/broadcast>.`);
                return;
            }
            await m.reply(forgetSenderKeyRecord(store, target)
                ? `Catatan distribusi sender key ${target} dihapus.`
                : `Tidak ada catatan distribusi sender key untuk ${target}.`);
            return;
        }
        const recorded = Object.keys(readSenderKeyRecords(store));
        const chats = [...new Set([
            ...(isSenderKeyChat(m.chat) ? [m.chat] : []),
            'status@broadcast',
            ...broadcastJids(store),
            ...recorded,
        ])];
        const senderKeyIdByChat = {};
        for (const chatJid of chats.slice(0, 20)) {
            const senderKeyId = await resolveSenderKeyId(suki, chatJid);
            if (senderKeyId !== null) {
                senderKeyIdByChat[chatJid] = senderKeyId;
            }
        }
        const memoryByChat = await syncFromMemory(
            store,
            suki?.authState?.keys,
            chats,
            { senderKeyIdByChat },
        );
        const summaries = summarizeSenderKeyRecords(
            readSenderKeyRecords(store),
            memoryByChat,
        ).filter((summary) => summary.holders > 0);
        if (summaries.length === 0) {
            await m.reply('Belum ada catatan distribusi sender key. Catatan terisi pasif dari sender-key-memory Baileys saat perintah ini dijalankan, jadi kirim pesan grup/status dulu lalu coba lagi.');
            return;
        }
        const shown = mode === 'stale'
            ? summaries.filter((summary) => summary.stale.length > 0)
            : summaries;
        if (shown.length === 0) {
            await m.reply('Tidak ada holder sender key yang basi di catatan.');
            return;
        }
        const lines = [
            mode === 'stale'
                ? 'Holder sender key basi (sudah tidak di sender-key-memory, atau unacked lama):'
                : 'Catatan distribusi sender key:',
        ];
        for (const summary of shown.slice(0, MAX_CHATS_SHOWN)) {
            lines.push(
                '',
                `${summary.chatJid}`,
                `keyId: ${summary.senderKeyId ?? 'tidak diketahui'}, holder: ${summary.holders}`
                    + `${summary.inMemory !== null ? ` (di memory: ${summary.inMemory})` : ''}`
                    + `, acked: ${summary.acked}, unacked: ${summary.unacked.length}, basi: ${summary.stale.length}`,
                `terakhir tercatat: ${formatTime(summary.updatedAt)} UTC`,
            );
            if (summary.stale.length > 0) {
                lines.push(`basi: ${summary.stale.slice(0, MAX_STALE_SHOWN).join(', ')}`
                    + (summary.stale.length > MAX_STALE_SHOWN
                        ? `, +${summary.stale.length - MAX_STALE_SHOWN} lagi`
                        : ''));
            }
        }
        if (shown.length > MAX_CHATS_SHOWN) {
            lines.push('', `+${shown.length - MAX_CHATS_SHOWN} chat lagi tidak ditampilkan.`);
        }
        lines.push(
            '',
            'Catatan ini pasif dari sender-key-memory: waktu tercatat adalah saat holder pertama terlihat, dan Baileys tidak memberi ack SKDM per device, jadi unacked berarti belum ada ack yang tercatat, bukan pasti belum diterima.',
        );
        await m.reply(lines.join('\n'));
    },
};
