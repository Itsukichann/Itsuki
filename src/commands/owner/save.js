/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { relative, resolve, sep } from 'node:path';
import { BotError } from '../../lib/errors.js';
import {
    isJavaScriptFile,
    resolveBotPath,
    writeCheckedJavaScript,
    writeSavedFile,
} from '../../lib/saved-files.js';

const MAX_BYTES = 10 * 1024 * 1024;

function displayPath(target) {
    return relative(resolve(), target).split(sep).join('/');
}

/**
 * Owner-only save. Saves the replied message's media bytes, or
 * its text when it carries no media, to the given path inside
 * the bot directory. Nested paths are allowed and parent
 * directories are created; the resolved target must stay inside
 * the bot directory. JavaScript files are syntax-checked before
 * they are moved into place, so a syntax error is never saved.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {string} opts.text - The path to save as, relative to the bot directory.
 */
export default {
    name: 'save',
    aliases: ['sv', 'sf'],
    description: 'Simpan media/teks yang di-reply ke jalur di folder bot, boleh bersarang (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 15000,
    async run(m, { text }) {
        const target = resolveBotPath(text.trim());
        if (target === undefined) {
            await m.reply('Berikan jalur file yang valid di dalam folder bot, tanpa .. atau jalur absolut. Contoh: .save src/events/messages.upsert/halo.js (reply media/teks).');
            return;
        }
        let data;
        try {
            data = await m.resolveMedia('buffer');
        } catch (error) {
            if (error instanceof BotError && error.code === 'no-media') {
                data = undefined;
            } else {
                throw error;
            }
        }
        if (data === undefined) {
            const quotedText = m.quoted?.text;
            if (quotedText === undefined || quotedText === '') {
                await m.reply('Reply media atau teks yang mau disimpan.');
                return;
            }
            data = Buffer.from(quotedText, 'utf8');
        }
        if (data.length > MAX_BYTES) {
            await m.reply('File terlalu besar, maksimal 10 MB.');
            return;
        }
        if (isJavaScriptFile(target)) {
            let code;
            try {
                code = new TextDecoder('utf-8', { fatal: true }).decode(data);
            } catch {
                await m.reply('Konten untuk file .js harus teks UTF-8 yang valid.');
                return;
            }
            const checked = await writeCheckedJavaScript(target, code);
            if (!checked.ok) {
                await m.reply(`Syntax error, tidak tersimpan:\n${checked.detail}`);
                return;
            }
            await m.reply(`Tersimpan: ${displayPath(target)} (${checked.bytes} bytes, syntax OK).`);
            return;
        }
        const bytes = await writeSavedFile(target, data);
        await m.reply(`Tersimpan: ${displayPath(target)} (${bytes} bytes).`);
    },
};
