/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { setProcessing } from '../../lib/media-helpers.js';
import { downloadFavicon, faviconSourceOf } from '../../lib/media-integrity.js';

function sourceOf(m, runtime) {
    let source = faviconSourceOf(m.quoted?.message)
        ?? faviconSourceOf(m.message?.message);
    if (!source && m.quoted?.key?.id && runtime?.store?.getMessage) {
        const stored = runtime.store.getMessage(m.quoted.key)
            ?? runtime.store.getMessage({ ...m.quoted.key, fromMe: true });
        source = faviconSourceOf(stored);
    }
    return source;
}

function imageShape(bytes) {
    if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
        return { mimetype: 'image/png', fileName: 'favicon.png' };
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
        return { mimetype: 'image/jpeg', fileName: 'favicon.jpg' };
    }
    if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') {
        return { mimetype: 'image/webp', fileName: 'favicon.webp' };
    }
    if (bytes.subarray(0, 3).toString() === 'GIF') {
        return { mimetype: 'image/gif', fileName: 'favicon.gif' };
    }
    return null;
}

async function runChecked(m, runtime) {
    const source = sourceOf(m, runtime);
    if (!source) {
        await m.reply(
            'Pesan link itu tidak membawa faviconMmsMetadata di data yang diterima bot, '
            + 'jadi favicon MMS-nya tidak bisa diambil. Field ini hanya ada di sebagian '
            + 'kiriman link; perlu contoh pesan yang benar-benar membawanya untuk verifikasi live.',
        );
        return;
    }
    const bytes = await downloadFavicon(source.metadata);
    const caption = `Favicon MMS${source.canonicalUrl ? ` untuk ${source.canonicalUrl}` : ''} (${bytes.length} byte)`;
    const shape = imageShape(bytes);
    if (shape) {
        await m.reply({ image: bytes, caption });
        return;
    }
    await m.reply({
        document: bytes,
        mimetype: source.metadata.mimetype ?? 'application/octet-stream',
        fileName: 'favicon.bin',
        caption,
    });
}

export default {
    name: 'favicon',
    aliases: ['faviconmms'],
    description: 'Ambil favicon MMS dari pesan link yang dibalas (extendedTextMessage.faviconMmsMetadata).',
    category: 'tools',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     */
    async run(m, runtime) {
        await setProcessing(m, true);
        try {
            await runChecked(m, runtime);
        } catch (error) {
            await m.reply(`Gagal mengambil favicon: ${error?.message ?? error}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
