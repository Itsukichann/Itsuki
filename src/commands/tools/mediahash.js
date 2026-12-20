/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { extractMessageContent, getContentType } from '@whiskeysockets/baileys';
import { verifyMediaHashes } from '../../lib/media-hash.js';

const MEDIA_TYPES = new Set([
    'imageMessage',
    'videoMessage',
    'audioMessage',
    'documentMessage',
    'stickerMessage',
]);

function mediaOf(content) {
    const extracted = extractMessageContent(content);
    const type = getContentType(extracted);
    if (!type || !MEDIA_TYPES.has(type)) {
        return undefined;
    }
    return { mediaType: type.replace('Message', ''), body: extracted[type] };
}

function verdict(match) {
    if (match === undefined) {
        return 'tidak dinyatakan di pesan';
    }
    return match ? 'cocok' : 'TIDAK cocok';
}

function declaredBase64(value) {
    if (!value) {
        return undefined;
    }
    if (value instanceof Uint8Array) {
        return Buffer.from(value).toString('base64');
    }
    return typeof value === 'string' ? value : undefined;
}

export default {
    name: 'mediahash',
    aliases: ['hashmedia', 'cekhash'],
    description: 'Verifikasi hash media yang dibalas: fileSha256 plaintext dan fileEncSha256 file terenkripsi dibanding hash di pesan.',
    category: 'tools',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     */
    async run(m) {
        const found = mediaOf(m.message?.message) ?? mediaOf(m.quoted?.message);
        if (!found) {
            await m.reply('Balas media (gambar, video, audio, dokumen, stiker) dengan .mediahash dulu.');
            return;
        }
        try {
            const { media } = await m.downloadMedia('buffer', { verifyHash: false });
            const body = found.body ?? {};
            const fileLength = typeof body.fileLength === 'number'
                ? body.fileLength
                : body.fileLength?.toNumber?.();
            const result = await verifyMediaHashes({
                media,
                mediaType: found.mediaType,
                fileSha256: body.fileSha256,
                fileEncSha256: body.fileEncSha256,
                mediaKey: body.mediaKey,
                fileLength,
            });
            const lines = [
                `Hash media (${found.mediaType}, ${result.byteLength} byte${result.fileLengthMatch === undefined ? '' : `, fileLength ${verdict(result.fileLengthMatch)}`}):`,
                `fileSha256: ${result.fileSha256} (${verdict(result.fileSha256Match)})`,
            ];
            if (result.fileEncSha256) {
                lines.push(`fileEncSha256: ${result.fileEncSha256} (${verdict(result.fileEncSha256Match)})`);
            } else {
                lines.push('fileEncSha256: tidak bisa dihitung (pesan tanpa mediaKey, misalnya media channel/plain).');
            }
            const declaredEnc = declaredBase64(body.fileEncSha256);
            if (declaredEnc && result.fileEncSha256Match === false) {
                lines.push(`fileEncSha256 di pesan: ${declaredEnc}`);
            }
            await m.reply(lines.join('\n'));
        } catch (error) {
            await m.reply(`Gagal mengunduh media: ${error?.message ?? error}`);
        }
    },
};
