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

const TRANSFER_URL_PATTERN = /https?:\/\/(?:www\.)?transfer\.it\/t\/[\w-]{12}/i;
const expiryFormatter = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
});
const USAGE = 'Kirim .transferit bersama media untuk upload (tambah angka hari untuk kedaluwarsa, misalnya .transferit 7), '
    + 'atau .transferit bersama link transfer.it untuk download. Maksimal 100 MB.';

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
    name: 'transferit',
    aliases: [],
    description: 'Upload media to Transfer.it or download a Transfer.it link',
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
        const url = findUrl(text, TRANSFER_URL_PATTERN)
            ?? findUrl(m.quoted?.text ?? '', TRANSFER_URL_PATTERN);
        if (url) {
            await setProcessing(m, true);
            try {
                const { downloadTransferIt } = await loadScraper('transferit');
                const { files } = await downloadTransferIt(url, { maxBytes: MAX_BYTES });
                for (const file of files) {
                    await sendFileByType(m, file, `${file.name} (${formatSize(file.size)})`);
                }
            } catch (error) {
                await m.reply(`Gagal mengunduh dari Transfer.it: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
            } finally {
                await setProcessing(m, false);
            }
            return;
        }
        let expiryDays;
        if (text !== '') {
            const days = Number(text);
            if (!Number.isInteger(days) || days < 1 || days > 365) {
                await m.reply(USAGE);
                return;
            }
            expiryDays = days;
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
            throw new BotError('transferit-media-type', 'transferit requires buffered media');
        }
        if (media.length > MAX_BYTES) {
            await m.reply('Media terlalu besar, maksimal 100 MB.');
            return;
        }
        const name = `transferit-${Date.now()}${EXTENSIONS[mimetype ?? ''] ?? '.bin'}`;
        await setProcessing(m, true);
        try {
            const { uploadTransferIt } = await loadScraper('transferit');
            const result = await uploadTransferIt(name, media, { expiryDays });
            const lines = [
                result.url,
                '',
                `Ukuran: ${formatSize(result.size)}`,
                'Via: Transfer.it',
            ];
            if (result.expiresAt) {
                lines.push(`Berlaku sampai: ${expiryFormatter.format(new Date(result.expiresAt))} WIB`);
            } else {
                lines.push('Berlaku: 90 hari (default Transfer.it)');
            }
            await m.reply(lines.join('\n'));
        } catch (error) {
            await m.reply(`Gagal mengunggah ke Transfer.it: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
