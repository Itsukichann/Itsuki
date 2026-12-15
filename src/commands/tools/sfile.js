/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { BotError } from '../../lib/errors.js';
import { findUrl, sendFileByType, setProcessing } from '../../lib/media-helpers.js';
import { loadScraper } from '../../scrapers/index.js';

const MAX_BYTES = 100 * 1024 * 1024;
const EXTENSIONS = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'video/mp4': '.mp4',
    'video/quicktime': '.mov',
    'video/webm': '.webm',
    'video/x-matroska': '.mkv',
    'audio/mpeg': '.mp3',
    'audio/wav': '.wav',
    'audio/ogg': '.ogg',
    'audio/mp4': '.m4a',
    'audio/flac': '.flac',
    'application/pdf': '.pdf',
    'application/zip': '.zip',
    'application/vnd.android.package-archive': '.apk',
    'text/plain': '.txt',
    'application/json': '.json',
};

const SFILE_URL_PATTERN = /https?:\/\/(?:www\.)?sfile\.(?:co|mobi)\/(?:download\/)?[A-Za-z0-9]{6,}/i;
const USAGE = 'Kirim .sfile bersama media untuk upload (tambah nama untuk nama file custom, contoh .sfile foto liburan), atau .sfile bersama link Sfile untuk download. '
    + 'Maksimal 100 MB. Sfile tidak menerima ekstensi video dan audio seperti mp4, mp3, dan ogg.';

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
    name: 'sfile',
    aliases: [],
    description: 'Upload media to Sfile or download a Sfile link',
    category: 'tools',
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
        const text = (runtime?.text ?? '').trim();
        const url = findUrl(text, SFILE_URL_PATTERN)
            ?? findUrl(m.quoted?.text ?? '', SFILE_URL_PATTERN);
        if (url) {
            await setProcessing(m, true);
            try {
                const { downloadSfile } = await loadScraper('sfile');
                const file = await downloadSfile(url, { maxBytes: MAX_BYTES });
                await sendFileByType(m, file, `${file.name} (${formatSize(file.size)})`);
            } catch (error) {
                await m.reply(`Gagal mengunduh dari Sfile: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
            } finally {
                await setProcessing(m, false);
            }
            return;
        }
        let downloaded;
        try {
            downloaded = await m.downloadMedia('buffer');
        } catch (error) {
            if (error instanceof BotError && error.code === 'no-media') {
                await m.reply(USAGE);
                return;
            }
            throw error;
        }
        const { media, mimetype } = downloaded;
        if (!Buffer.isBuffer(media)) {
            throw new BotError('sfile-media-type', 'sfile requires buffered media');
        }
        if (media.length > MAX_BYTES) {
            await m.reply('Media terlalu besar, maksimal 100 MB.');
            return;
        }
        const extension = EXTENSIONS[mimetype ?? ''] ?? '.bin';
        const custom = text.replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 100);
        const name = custom
            ? (custom.toLowerCase().endsWith(extension) ? custom : `${custom}${extension}`)
            : `sfile-${Date.now()}${extension}`;
        await setProcessing(m, true);
        try {
            const { uploadSfile } = await loadScraper('sfile');
            const result = await uploadSfile(name, media);
            await m.reply([
                result.url,
                '',
                `Ukuran: ${formatSize(result.size)}`,
                'Via: Sfile',
            ].join('\n'));
        } catch (error) {
            await m.reply(`Gagal mengunggah ke Sfile: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
