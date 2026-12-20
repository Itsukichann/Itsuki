/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { fetchChatLockSettings, validateSecretCode } from '../../lib/chat-lock.js';

const attempts = [];

export default {
    name: 'chatlock',
    aliases: ['lockchat'],
    description: 'Status chat-lock secret code dari syncd regular_low, atau .chatlock validate <kode> untuk mencocokkan kode (owner saja, DM saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 30000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {string[]} runtime.args - Command arguments.
     */
    async run(m, runtime) {
        const [sub, ...rest] = runtime.args ?? [];
        try {
            const result = await fetchChatLockSettings(runtime.suki);
            if (result.absent) {
                await m.reply('Record setting_chatLock tidak ada di syncd regular_low. Secret code chat lock belum terpasang, atau belum tersync ke companion.');
                return;
            }
            if (result.malformed) {
                await m.reply(`Record chat-lock malformed menurut aturan WA Web: ${result.malformed}.`);
                return;
            }
            if (sub !== 'validate') {
                const lines = [
                    'Chat-lock settings (syncd regular_low, read-only):',
                    `Sembunyikan chat terkunci: ${result.hideLockedChats ? 'ya' : 'tidak'}`,
                    result.secret
                        ? `Secret code terpasang: PBKDF2-HMAC-SHA512, iterations ${result.secret.iterations}, salt ${result.secret.salt.length} byte, hash ${result.secret.data.length} byte.`
                        : 'Secret code belum terpasang.',
                ];
                if (result.secret) {
                    lines.push('Cocokkan dengan .chatlock validate <kode> di DM ini. Kode yang kamu ketik tetap ada di chat dan store bot, hapus pesannya setelahnya.');
                }
                await m.reply(lines.join('\n'));
                return;
            }
            if (m.isGroup) {
                await m.reply('Validate hanya di DM, jangan ketik secret code di grup.');
                return;
            }
            if (!result.secret) {
                await m.reply('Secret code belum terpasang, tidak ada yang dicocokkan.');
                return;
            }
            const code = rest.join(' ');
            if (!code) {
                await m.reply('Pakai .chatlock validate <kode>.');
                return;
            }
            const now = Date.now();
            while (attempts.length && now - attempts[0] > 3600000) {
                attempts.shift();
            }
            if (attempts.length >= 5) {
                await m.reply('Terlalu banyak percobaan validate jam ini, coba lagi nanti.');
                return;
            }
            attempts.push(now);
            const ok = await validateSecretCode(result.secret, code);
            await m.reply(ok
                ? 'Kode benar. Hapus pesan berisi kode tadi dari chat ini.'
                : 'Kode salah. Hapus pesan berisi kode tadi dari chat ini.');
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal membaca chat-lock${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
    },
};
