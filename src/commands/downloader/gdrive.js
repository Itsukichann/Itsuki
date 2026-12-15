/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { findUrl, sendFileByType, setProcessing } from '../../lib/media-helpers.js';
import { loadScraper } from '../../scrapers/index.js';

const DRIVE_URL_PATTERN = /https?:\/\/drive\.google\.com\/(?:file\/d\/[\w-]+|open\?id=[\w-]+|uc\?[^\s]*id=[\w-]+)[^\s]*/i;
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
    name: 'gdrive',
    aliases: ['drive'],
    description: 'Download a file from a Google Drive link',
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
        const url = findUrl(runtime?.text ?? '', DRIVE_URL_PATTERN)
            ?? findUrl(m.quoted?.text ?? '', DRIVE_URL_PATTERN);
        if (!url) {
            await m.reply('Kirim .gdrive bersama link file Google Drive, atau reply link-nya dengan .gdrive. Maksimal 100 MB.');
            return;
        }
        await setProcessing(m, true);
        try {
            const { downloadDriveFile } = await loadScraper('gdrive');
            const file = await downloadDriveFile(url, { maxBytes: MAX_BYTES });
            await sendFileByType(m, file, `${file.name} (${formatSize(file.size)})`);
        } catch (error) {
            await m.reply(`Gagal mengunduh dari Google Drive: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
