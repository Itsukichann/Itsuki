/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { findUrl, sendFileByType, setProcessing } from '../../lib/media-helpers.js';
import { loadScraper } from '../../scrapers/index.js';

const PIXELDRAIN_URL_PATTERN = /https?:\/\/(?:www\.)?pixeldrain\.com\/u\/[^\s]+/i;
const MAX_BYTES = 100 * 1024 * 1024;

function formatSize(bytes) {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

export default {
    name: 'pixeldrain',
    aliases: ['pd'],
    description: 'Download a file from a Pixeldrain link',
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
        const url = findUrl(runtime?.text ?? '', PIXELDRAIN_URL_PATTERN)
            ?? findUrl(m.quoted?.text ?? '', PIXELDRAIN_URL_PATTERN);
        if (!url) {
            await m.reply('Kirim .pixeldrain bersama link file Pixeldrain, atau reply link-nya dengan .pixeldrain. Maksimal 100 MB.');
            return;
        }
        await setProcessing(m, true);
        try {
            const { downloadPixeldrain } = await loadScraper('pixeldrain');
            const file = await downloadPixeldrain(url, { maxBytes: MAX_BYTES });
            await sendFileByType(m, file, `${file.name} (${formatSize(file.size)})`);
        } catch (error) {
            await m.reply(`Gagal mengunduh dari Pixeldrain: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
