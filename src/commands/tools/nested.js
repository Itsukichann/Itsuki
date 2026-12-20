/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { setProcessing } from '../../lib/media-helpers.js';
import { downloadNestedMedia, nestedMediaSourcesOf } from '../../lib/nested-media.js';

async function runChecked(m, runtime) {
    let sources = nestedMediaSourcesOf(m.quoted?.message);
    if (!sources.length) {
        sources = nestedMediaSourcesOf(m.message?.message);
    }
    if (!sources.length && m.quoted?.key?.id && runtime?.store?.getMessage) {
        const stored = runtime.store.getMessage(m.quoted.key)
            ?? runtime.store.getMessage({ ...m.quoted.key, fromMe: true });
        sources = nestedMediaSourcesOf(stored);
    }
    if (!sources.length) {
        await m.reply('Reply hasil Meta AI Imagine, stiker Lottie, pesan produk, musik/anotasi musik, atau carousel dulu, lalu .nested.');
        return;
    }
    let sent = 0;
    for (const source of sources) {
        const bytes = await downloadNestedMedia(source);
        if (source.kind === 'image') {
            await m.reply({ image: bytes, caption: source.label });
        } else if (source.kind === 'video') {
            await m.reply({ video: bytes, mimetype: 'video/mp4', caption: source.label });
        } else if (source.kind === 'audio') {
            await m.reply({ audio: bytes, mimetype: source.mimetype, caption: source.label });
        } else {
            await m.reply({
                document: bytes,
                mimetype: source.mimetype || 'application/octet-stream',
                fileName: source.fileName || 'media.bin',
                caption: source.label,
            });
        }
        sent += 1;
    }
    if (!sent) {
        await m.reply('Media bersarangnya tidak bisa diunduh.');
    }
}

/**
 * Download media nested inside containers Baileys does not
 * unwrap: Meta AI Imagine high-res media, Lottie stickers,
 * product images, music artwork (including music annotations on photos/videos), and carousel card media.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} runtime - Command runtime.
 */
export default {
    name: 'nested',
    aliases: ['bersarang', 'imagine'],
    description: 'Ambil media bersarang dari pesan yang di-reply: Meta AI Imagine high-res, stiker Lottie, gambar produk, artwork musik (termasuk anotasi musik di foto/video), media kartu carousel.',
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
            await m.reply('Gagal mengambil media bersarang. Coba pesan lain ya.');
        } finally {
            await setProcessing(m, false);
        }
    },
};
