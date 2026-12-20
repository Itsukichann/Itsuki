/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { downloadMediaMessage } from '@whiskeysockets/baileys';
import { setProcessing } from '../../lib/media-helpers.js';
import { requestMediaReupload, rmrEligibility } from '../../lib/media-retry.js';

async function sendRecovered(m, { bytes, field, body }) {
    const caption = 'Media berhasil diminta upload ulang (RMR).';
    if (field === 'imageMessage') {
        await m.reply({ image: bytes, caption });
    } else if (field === 'videoMessage') {
        await m.reply({ video: bytes, caption, mimetype: 'video/mp4', gifPlayback: Boolean(body.gifPlayback) });
    } else if (field === 'audioMessage') {
        await m.reply({ audio: bytes, mimetype: body.mimetype ?? 'audio/ogg; codecs=opus', ptt: Boolean(body.ptt) });
    } else if (field === 'stickerMessage') {
        await m.reply({ sticker: bytes });
    } else if (field === 'documentMessage') {
        await m.reply({
            document: bytes,
            fileName: body.fileName ?? 'file',
            mimetype: body.mimetype ?? 'application/octet-stream',
            caption,
        });
    } else {
        await m.reply({
            document: bytes,
            fileName: 'sticker-pack.zip',
            mimetype: 'application/zip',
            caption,
        });
    }
}

async function runChecked(m, runtime) {
    if (!m.quoted?.key?.id) {
        await m.reply('Reply media lama yang sudah tidak bisa didownload, lalu .rmr.');
        return;
    }
    const stored = runtime?.store?.listMessages?.(m.chat, 200)
        ?.find((entry) => entry.key?.id === m.quoted.key.id);
    const message = stored?.message
        ? { key: stored.key, message: stored.message }
        : {
            key: m.quoted.key,
            message: runtime?.store?.getMessage(m.quoted.key) ?? m.quoted.message,
        };
    const verdict = rmrEligibility(message.key, message.message);
    if (!verdict.ok) {
        await m.reply(verdict.reason);
        return;
    }
    try {
        const recovered = await requestMediaReupload(runtime.suki, message, {
            download: (msg) => downloadMediaMessage(msg, 'buffer', {}),
        });
        await sendRecovered(m, recovered);
    } catch (error) {
        const code = error?.output?.statusCode ?? error?.statusCode;
        if (error?.code === 'rmr-timeout') {
            await m.reply('Perangkat pengirim tidak menjawab dalam 60 detik. Pastikan HP pengirim online, lalu coba lagi.');
        } else if (code === 404) {
            await m.reply('Pengirim menjawab media itu sudah tidak ada di perangkatnya, tidak bisa diupload ulang.');
        } else {
            await m.reply(`Gagal meminta upload ulang${code ? ` (kode ${code})` : ''}, coba lagi nanti.`);
        }
    }
}

/**
 * Ask the sender device to re-upload expired quoted media
 * (media retry / RMR) and resend the recovered file.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} runtime - Command runtime.
 */
export default {
    name: 'rmr',
    aliases: ['reupload'],
    description: 'Minta pengirim upload ulang media lama yang di-reply (RMR), lalu kirim hasilnya.',
    category: 'tools',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, runtime) {
        await setProcessing(m, true);
        try {
            await runChecked(m, runtime);
        } finally {
            await setProcessing(m, false);
        }
    },
};
