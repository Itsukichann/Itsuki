/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { getAbProp } from '../../lib/abprops.js';
import {
    EPHEMERAL_SYNC_DURATIONS,
    getEphemeralSyncSetting,
    sendEphemeralSyncResponse,
} from '../../lib/ephemeral-sync-response.js';

function formatSetting(setting) {
    if (!setting) {
        return 'belum ada catatan lokal untuk DM ini';
    }
    const duration = setting.duration === 0 ? 'off' : `${setting.duration} detik`;
    return `${duration}, settingTimestamp ${setting.settingTimestamp}, initiator ${setting.initiator}`;
}

export default {
    name: 'esr',
    aliases: ['ephemeralsync', 'sync-ephemeral'],
    description: 'Kirim ephemeral sync response ke DM ini (owner saja): .esr off/24h/7d/90d, tanpa argumen untuk status.',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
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
        if (m.isGroup || (!m.chat.endsWith('@s.whatsapp.net') && !m.chat.endsWith('@lid'))) {
            await m.reply('Ephemeral sync response hanya untuk DM, bukan grup/channel/status.');
            return;
        }
        const abValue = await getAbProp(suki, 'ephemeral_sync_response').catch(() => null);
        const abLine = `AB ephemeral_sync_response: ${abValue ?? 'tidak terbaca (default WA Web: off)'}.`;
        const key = runtime?.args?.[0]?.toLowerCase();
        if (!key) {
            await m.reply([
                `Setting ephemeral lokal: ${formatSetting(getEphemeralSyncSetting(store, m.chat))}.`,
                abLine,
                `Kirim sync response manual: ${prefix}esr off/24h/7d/90d. Otomatis hanya jalan saat AB-nya on dan pesan masuk kalah resolusi dari catatan lokal.`,
            ].join('\n'));
            return;
        }
        if (!Object.hasOwn(EPHEMERAL_SYNC_DURATIONS, key)) {
            await m.reply(`Cara pakai: ${prefix}esr off/24h/7d/90d`);
            return;
        }
        const settings = {
            duration: EPHEMERAL_SYNC_DURATIONS[key],
            settingTimestamp: Math.floor(Date.now() / 1000),
            initiator: 'chat',
            trigger: 'chat_settings',
            initiatedByMe: true,
        };
        try {
            await sendEphemeralSyncResponse(suki, m.chat, settings, store);
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal mengirim ephemeral sync response${code ? ` (kode ${code})` : ''}, coba lagi nanti.`);
            return;
        }
        const abOff = abValue !== 'true' && abValue !== '1';
        await m.reply([
            `Ephemeral sync response terkirim: timer DM disinkronkan ke ${key}.`,
            abLine,
            ...(abOff
                ? ['AB-nya belum on di akun ini, jadi HP lawan bisa mengabaikannya; itu batas rollout-nya, bukan kegagalan kirim.']
                : []),
        ].join('\n'));
    },
};
