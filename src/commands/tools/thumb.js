/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { setProcessing } from '../../lib/media-helpers.js';
import { downloadThumbnailPreview, thumbnailSourceOf } from '../../lib/thumbnail-preview.js';

async function runChecked(m, runtime) {
    let source = thumbnailSourceOf(m.quoted?.message)
        ?? thumbnailSourceOf(m.message?.message);
    if (!source && m.quoted?.key?.id && runtime?.store?.getMessage) {
        const stored = runtime.store.getMessage(m.quoted.key)
            ?? runtime.store.getMessage({ ...m.quoted.key, fromMe: true });
        source = thumbnailSourceOf(stored);
    }
    if (!source) {
        await m.reply('Reply foto, video, dokumen, atau sticker pack yang punya thumbnail dulu, lalu .thumb.');
        return;
    }
    const bytes = await downloadThumbnailPreview(source);
    if (!bytes) {
        await m.reply('Thumbnail preview-nya tidak bisa diunduh.');
        return;
    }
    await m.reply({ image: bytes, caption: 'Thumbnail preview' });
}

/**
 * Send the server-generated preview thumbnail of the quoted
 * media without downloading the full file.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} runtime - Command runtime.
 */
export default {
    name: 'thumb',
    aliases: ['thumbnail'],
    description: 'Ambil thumbnail preview media yang di-reply tanpa download file penuh.',
    category: 'tools',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        await setProcessing(m, true);
        try {
            await runChecked(m, runtime);
        } catch {
            await m.reply('Gagal mengambil thumbnail preview. Coba media lain ya.');
        } finally {
            await setProcessing(m, false);
        }
    },
};
