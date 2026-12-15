/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { loadScraper } from '../../scrapers/index.js';
import { findUrl, setProcessing } from '../../lib/media-helpers.js';

const MEGA_URL_PATTERN = /https?:\/\/(?:www\.)?mega\.(?:nz|co\.nz)\/(?:file\/[\w-]+#[\w-]+|#![\w-]+![\w-]+)/i;
const MAX_BYTES = 100 * 1024 * 1024;
const MIMETYPES = {
    pdf: 'application/pdf',
    zip: 'application/zip',
    mp4: 'video/mp4',
    mp3: 'audio/mpeg',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    txt: 'text/plain',
    apk: 'application/vnd.android.package-archive',
    gif: 'image/gif',
    webp: 'image/webp',
    mkv: 'video/x-matroska',
    mov: 'video/quicktime',
    avi: 'video/x-msvideo',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    flac: 'audio/flac',
    rar: 'application/vnd.rar',
    '7z': 'application/x-7z-compressed',
    tar: 'application/x-tar',
    gz: 'application/gzip',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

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
            const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
            await m.reply({
                document: file.bytes,
                fileName: file.name,
                mimetype: MIMETYPES[extension] ?? 'application/octet-stream',
                caption: `${file.name} (${formatSize(file.size)})`,
            });
        } catch (error) {
            await m.reply(`Gagal mengunduh dari Mega: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
