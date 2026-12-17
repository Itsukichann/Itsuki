/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { findUrl, sendFileByType, setProcessing } from '../../lib/media-helpers.js';
import { loadScraper } from '../../scrapers/index.js';

const GITHUB_URL_PATTERN = /https?:\/\/(?:github\.com|raw\.githubusercontent\.com)\/[^\s]+/i;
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
    name: 'github',
    aliases: ['gh', 'gitclone', 'gitdl', 'gclone'],
    description: 'Download a repository zip or file from a GitHub link',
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
        const url = findUrl(runtime?.text ?? '', GITHUB_URL_PATTERN)
            ?? findUrl(m.quoted?.text ?? '', GITHUB_URL_PATTERN);
        if (!url) {
            await m.reply('Kirim .github bersama link repo atau file GitHub, atau reply link-nya dengan .github. Maksimal 100 MB.');
            return;
        }
        await setProcessing(m, true);
        try {
            const { downloadGithub } = await loadScraper('github');
            const file = await downloadGithub(url, { maxBytes: MAX_BYTES });
            await sendFileByType(m, file, `${file.name} (${formatSize(file.size)})`);
        } catch (error) {
            await m.reply(`Gagal mengunduh dari GitHub: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
