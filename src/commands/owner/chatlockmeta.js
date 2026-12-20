/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { fetchChatLockSettings } from '../../lib/chat-lock.js';
import {
    chatLockMetaSelfTest,
    chatLockSettingsMeta,
} from '../../lib/chat-lock-settings-meta.js';

export default {
    name: 'chatlockmeta',
    aliases: ['lockmeta'],
    description: 'Metadata permukaan ChatLockSettings syncd regular_low: bentuk saja, tanpa salt/hash/kode (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 30000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     */
    async run(m, runtime) {
        try {
            const self = chatLockMetaSelfTest();
            const meta = chatLockSettingsMeta(await fetchChatLockSettings(runtime.suki));
            const lines = ['Metadata ChatLockSettings (syncd regular_low, read-only):'];
            if (meta.absent) {
                lines.push('- record setting_chatLock tidak ada / belum tersync ke companion');
            } else if (meta.malformed && !meta.secretPresent) {
                lines.push(`- malformed: ${meta.malformed}`);
            } else {
                lines.push(`- sembunyikan chat terkunci: ${meta.hideLockedChats ? 'ya' : 'tidak'}`);
                lines.push(meta.secretPresent
                    ? `- secret code: ${meta.transformer}, iterations ${meta.iterations} (${meta.iterationBucket}), salt ${meta.saltBytes} byte, hash ${meta.hashBytes} byte, encoding ${meta.encoding}`
                    : '- secret code belum terpasang');
                if (meta.malformed) {
                    lines.push(`- catatan malformed: ${meta.malformed}`);
                }
            }
            lines.push(`- self-test mock: malformed terflag ${self.malformedFlagged}, absent terflag ${self.absentFlagged}, material secret bocor: ${self.secretMaterialLeaked}`);
            lines.push('', 'Hanya metadata bentuk yang ditampilkan; salt, hash, dan kode tidak pernah keluar dari modul chat-lock.');
            await m.reply(lines.join('\n'));
        } catch (error) {
            await m.reply(`Metadata chat-lock gagal: ${error?.message ?? error}`);
        }
    },
};
