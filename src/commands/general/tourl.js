/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { BotError } from '../../lib/errors.js';
import { loadScraper } from '../../scrapers/index.js';

const IMAGE_EXTENSIONS = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'image/avif': '.avif',
    'image/bmp': '.bmp',
    'image/svg+xml': '.svg',
    'image/x-icon': '.ico',
    'image/tiff': '.tiff',
};

const ALL2URL_EXTENSIONS = {
    ...IMAGE_EXTENSIONS,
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
    'text/plain': '.txt',
    'application/json': '.json',
};

const expiryFormatter = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
});

function formatSize(bytes) {
    if (!Number.isFinite(bytes)) {
        return 'tidak diketahui';
    }
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

function formatExpiry(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
        return 'tidak diketahui';
    }
    return `${expiryFormatter.format(date)} WIB`;
}

/**
 * Upload the command's own or quoted media and reply with its URL
 * plus size, type, uploader, and expiry info. Images go to ImgLink
 * (private); everything else goes to All2URL (unlisted, 24 hours).
 * Manage and edit tokens from the upload results are never shown.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 */
export default {
    name: 'tourl',
    aliases: [],
    description: 'Unggah media dan balas dengan URL-nya.',
    category: 'general',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m) {
        let downloaded;
        try {
            downloaded = await m.downloadMedia('buffer');
        } catch (error) {
            if (error instanceof BotError && error.code === 'no-media') {
                await m.reply('Kirim .tourl bersama media, atau reply media dengan .tourl.');
                return;
            }
            throw error;
        }
        const { type, media, mimetype } = downloaded;
        if (!Buffer.isBuffer(media)) {
            throw new BotError('tourl-media-type', 'tourl requires buffered media');
        }
        const mime = mimetype || '';
        const imageExt = IMAGE_EXTENSIONS[mime];
        const name = `tourl-${Date.now()}${imageExt ?? ALL2URL_EXTENSIONS[mime] ?? '.bin'}`;
        let result;
        let via;
        try {
            if (imageExt) {
                const { uploadToImgLink } = await loadScraper('imglink');
                result = await uploadToImgLink({ data: media, name });
                via = 'ImgLink (private)';
            } else {
                const { uploadToAll2Url } = await loadScraper('all2url');
                result = await uploadToAll2Url({ data: media, name });
                via = 'All2URL (unlisted)';
            }
        } catch (error) {
            await m.reply(`Gagal mengunggah: ${error.message}`);
            return;
        }
        const size = Number.isFinite(result.size) ? result.size : media.length;
        const lines = [
            result.url,
            '',
            `Ukuran: ${formatSize(size)}`,
            `Jenis: ${mime || type}`,
            `Via: ${via}`,
        ];
        if (via.startsWith('All2URL')) {
            lines.push(`Berlaku sampai: ${formatExpiry(result.expiresAt)}`);
        } else {
            lines.push('Berlaku: tanpa batas (klaim layanan)');
        }
        await m.reply(lines.join('\n'));
    },
};
