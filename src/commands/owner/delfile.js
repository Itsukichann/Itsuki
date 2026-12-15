/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { stat, unlink } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { resolveBotPath } from '../../lib/saved-files.js';

function displayPath(target) {
    return relative(resolve(), target).split(sep).join('/');
}

/**
 * Owner-only delete. Removes one file inside the bot directory;
 * nested paths are allowed, directories are refused, and the
 * resolved target must stay inside the bot directory.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {string} opts.text - The path to delete, relative to the bot directory.
 */
export default {
    name: 'delfile',
    aliases: ['del'],
    description: 'Hapus file di dalam folder bot, boleh bersarang (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, { text }) {
        const target = resolveBotPath(text.trim());
        if (target === undefined) {
            await m.reply('Berikan jalur file yang valid di dalam folder bot, tanpa .. atau jalur absolut. Contoh: .delfile src/events/messages.upsert/halo.js');
            return;
        }
        let info;
        try {
            info = await stat(target);
        } catch (error) {
            if (error?.code === 'ENOENT') {
                await m.reply('File tidak ditemukan.');
                return;
            }
            throw error;
        }
        if (!info.isFile()) {
            await m.reply('Jalur itu folder, bukan file. Hapus file di dalamnya satu per satu.');
            return;
        }
        await unlink(target);
        await m.reply(`Terhapus: ${displayPath(target)} (${info.size} bytes).`);
    },
};
