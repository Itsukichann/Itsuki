/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { fetchResendMissingKeys, groupParticipantJids } from '../../lib/fetch-resend-missing-keys.js';

/**
 * @param {object} summary - Summary from fetchResendMissingKeys.
 * @param {string} scope - What was refreshed, for the first line.
 * @returns {string} Owner-facing result lines.
 */
function formatSummary(summary, scope) {
    const lines = [
        `Fetch missing keys (${scope}):`,
        `User dicek: ${summary.users}`,
        `Device dicek: ${summary.devicesChecked}`,
        `Device punya sesi: ${summary.devicesWithSession}`,
        `Diminta ke server: ${summary.requested}`,
        `Bundle diperbarui: ${summary.injected}`,
    ];
    if (summary.errors.length > 0) {
        lines.push(`Tidak berubah/error: ${summary.errors.length}`);
    }
    const queryError = summary.errors.find((error) => !error.jid);
    if (summary.requested === 0) {
        lines.push('Tidak ada device bersesi yang perlu dicek; device tanpa sesi diambil jalur kirim biasa.');
    } else if (queryError) {
        lines.push(`Query key_fetch gagal${queryError.code ? ` (kode ${queryError.code})` : ''}: server tidak menjawab, jadi status registrasi belum terbukti.`);
    } else if (summary.injected === 0) {
        lines.push('Server tidak memberi bundle baru; registrasi device yang dicek masih sama.');
    }
    return lines.join('\n');
}

export default {
    name: 'fetchkeys',
    aliases: ['missingkeys'],
    description: 'Cek kunci sesi device yang basi (fetchResendMissingKeys): di grup untuk semua member, atau .fetchkeys <nomor> (owner saja).',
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
        try {
            const digits = String(runtime?.args?.[0] ?? '').replace(/^\+/, '').replace(/[\s-]/g, '');
            if (/^\d{5,15}$/.test(digits)) {
                const summary = await fetchResendMissingKeys(suki, [`${digits}@s.whatsapp.net`]);
                await m.reply(formatSummary(summary, digits));
                return;
            }
            if (m.quoted?.key?.participant || m.quoted?.sender) {
                const target = m.quoted.key.participant ?? m.quoted.sender;
                const summary = await fetchResendMissingKeys(suki, [target]);
                await m.reply(formatSummary(summary, 'pengirim pesan yang di-reply'));
                return;
            }
            if (m.isGroup) {
                const participants = await groupParticipantJids(suki, store, m.chat);
                const summary = await fetchResendMissingKeys(suki, participants);
                await m.reply(formatSummary(summary, 'member grup ini'));
                return;
            }
            await m.reply(`Pakai ${prefix}fetchkeys di grup, balas pesan target dengan ${prefix}fetchkeys, atau ${prefix}fetchkeys <nomor>.`);
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal fetch missing keys${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
    },
};
