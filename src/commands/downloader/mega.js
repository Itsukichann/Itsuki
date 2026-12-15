/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { loadScraper } from '../../scrapers/index.js';
import { findUrl, sendFileByType, setProcessing } from '../../lib/media-helpers.js';

const MEGA_URL_PATTERN = /https?:\/\/(?:www\.)?mega\.(?:nz|co\.nz)\/(?:file\/[\w-]+#[\w-]+|#![\w-]+![\w-]+)/i;
const MAX_BYTES = 100 * 1024 * 1024;
function formatSize(bytes) {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default {
    name: 'mega',
    aliases: [],
    description: 'Download a file from a Mega link',
    category: 'downloader',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {string} [runtime.text] - Command text after the command name.
     */
    async run(m, runtime) {
        const url = findUrl(runtime?.text ?? '', MEGA_URL_PATTERN)
            ?? findUrl(m.quoted?.text ?? '', MEGA_URL_PATTERN);
        if (!url) {
            await m.reply('Kirim .mega bersama link file Mega, atau reply link Mega dengan .mega. Maksimal 100 MB.');
            return;
        }
        await setProcessing(m, true);
        try {
            const { downloadMegaFile } = await loadScraper('mega');
            const file = await downloadMegaFile(url, { maxBytes: MAX_BYTES });
            await sendFileByType(m, file, `${file.name} (${formatSize(file.size)})`);
        } catch (error) {
            await m.reply(`Gagal mengunduh dari Mega: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
