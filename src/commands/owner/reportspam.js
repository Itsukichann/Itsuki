/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { botCreatedParent } from '../../lib/addon-send.js';
import { reportSpam } from '../../lib/report-spam.js';

/**
 * @param {string} jid - User or group JID.
 * @returns {string} Bare user/group portion.
 */
function userPart(jid) {
    return String(jid ?? '').split('@')[0].split(':')[0];
}

export default {
    name: 'reportspam',
    aliases: ['spamreport'],
    description: 'Laporkan spam ke WhatsApp: balas pesan target dengan .reportspam, atau .reportspam <nomor> (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} [runtime.store] - Bot store.
     * @param {string[]} [runtime.args] - Words after the command.
     * @param {string} [runtime.prefix] - Command prefix for the usage text.
     */
    async run(m, runtime) {
        const { suki, store } = runtime;
        const prefix = runtime?.prefix ?? '.';
        if (m.chat.endsWith('@newsletter') || m.chat === 'status@broadcast') {
            await m.reply('Report spam channel/status belum didukung command ini.');
            return;
        }
        const botNumber = userPart(suki.user?.id);
        let report;
        if (m.quoted?.key?.id) {
            if (botCreatedParent(suki, store, m.quoted)) {
                await m.reply('Itu pesan bot sendiri, tidak perlu dilaporkan.');
                return;
            }
            const stored = store?.listMessages?.(m.chat, 200)
                ?.find((entry) => entry.key?.id === m.quoted.key.id);
            const content = stored?.message
                ?? store?.getMessage(m.quoted.key)
                ?? m.quoted.message;
            const entry = {
                id: m.quoted.key.id,
                timestamp: Number(stored?.messageTimestamp) || m.timestamp,
                content,
            };
            if (m.isGroup) {
                const participant = m.quoted.key.participant ?? m.quoted.sender;
                if (!participant || userPart(participant) === botNumber) {
                    await m.reply('Pengirim pesan itu tidak terbaca, laporan dibatalkan.');
                    return;
                }
                const metadata = await suki.groupMetadata(m.chat).catch(() => undefined);
                report = {
                    jid: m.chat,
                    subject: metadata?.subject,
                    messages: [{ ...entry, from: m.chat, participant }],
                };
            } else {
                const sender = m.quoted.key.participant ?? m.quoted.sender ?? m.chat;
                if (userPart(sender) === botNumber || userPart(sender) === m.senderNumber) {
                    await m.reply('Targetnya akun sendiri, laporan dibatalkan.');
                    return;
                }
                report = {
                    jid: sender,
                    messages: [{ ...entry, from: sender }],
                };
            }
        } else {
            const digits = String(runtime?.args?.[0] ?? '').replace(/^\+/, '').replace(/[\s-]/g, '');
            if (/^\d{5,15}$/.test(digits)) {
                if (digits === botNumber || digits === m.senderNumber) {
                    await m.reply('Targetnya akun sendiri, laporan dibatalkan.');
                    return;
                }
                report = { jid: `${digits}@s.whatsapp.net`, spamFlow: 'overflow_menu_report' };
            } else if (m.isGroup) {
                const metadata = await suki.groupMetadata(m.chat).catch(() => undefined);
                report = {
                    jid: m.chat,
                    subject: metadata?.subject,
                    spamFlow: 'group_info_report',
                };
            } else {
                await m.reply(`Balas pesan target dengan ${prefix}reportspam, atau sebutkan nomornya: ${prefix}reportspam <nomor>.`);
                return;
            }
        }
        let result;
        try {
            result = await reportSpam(suki, report);
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal mengirim laporan spam${code ? ` (kode ${code})` : ''}, coba lagi nanti.`);
            return;
        }
        await m.reply(result.reportId
            ? `Laporan spam terkirim ke WhatsApp (id laporan ${result.reportId}).`
            : 'Laporan spam terkirim ke WhatsApp.');
    },
};
