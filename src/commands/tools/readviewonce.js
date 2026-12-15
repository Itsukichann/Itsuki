/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { downloadMediaMessage } from '@whiskeysockets/baileys';
import { convertToVoiceNote } from '../../lib/media-helpers.js';

const MEDIA_KINDS = ['imageMessage', 'videoMessage', 'audioMessage', 'extendedTextMessage'];

function mediaOf(message) {
    let content = message;
    let wrapped = false;
    for (let depth = 0; depth < 4; depth += 1) {
        const inner = content?.viewOnceMessageV2?.message
            ?? content?.viewOnceMessage?.message
            ?? content?.viewOnceMessageV2Extension?.message;
        if (!inner || typeof inner !== 'object') {
            break;
        }
        content = inner;
        wrapped = true;
    }
    for (const kind of MEDIA_KINDS) {
        const body = content?.[kind];
        if (!body || typeof body !== 'object') {
            continue;
        }
        if (!wrapped && body.viewOnce !== true) {
            continue;
        }
        if (kind === 'extendedTextMessage' && typeof body.text === 'string') {
            return { kind, body };
        }
        if (body.mediaKey && (body.directPath || body.url)) {
            return { kind, body };
        }
    }
    return null;
}

/**
 * Re-send a view-once photo, video, or voice note as an ordinary
 * message. Reply to the view-once message with the command; the
 * quoted payload often carries no media, so the full message is
 * read back from the store by its stanza id.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {import('../../store/index.js').StoreHandle} [opts.store] - Store holding the full view-once message.
 * @param {import('@whiskeysockets/baileys').WASocket} [opts.suki] - Socket for media re-upload requests.
 */
export default {
    name: 'readviewonce',
    aliases: ['rvo'],
    description: 'Kirim ulang pesan sekali lihat sebagai pesan biasa. Reply pesan-nya.',
    category: 'tools',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, { store, suki } = {}) {
        const quoted = m.quoted;
        let found = mediaOf(quoted?.message);
        if (!found && quoted?.key?.id && store?.getMessage) {
            const stored = store.getMessage(quoted.key)
                ?? store.getMessage({ ...quoted.key, fromMe: true });
            found = mediaOf(stored);
        }
        if (!found) {
            await m.reply('Reply foto, video, voice note, atau teks sekali lihat-nya dulu.');
            return;
        }
        if (found.kind === 'extendedTextMessage') {
            await m.reply(found.body.text);
            return;
        }
        const buffer = await downloadMediaMessage(
            { key: quoted.key, message: { [found.kind]: found.body } },
            'buffer',
            {},
            { reuploadRequest: suki?.updateMediaMessage },
        );
        if (found.kind === 'imageMessage') {
            await m.reply({ image: buffer, mimetype: found.body.mimetype, caption: found.body.caption });
        } else if (found.kind === 'videoMessage') {
            await m.reply({ video: buffer, mimetype: found.body.mimetype, caption: found.body.caption });
        } else {
            const converted = await convertToVoiceNote(buffer);
            await m.reply({
                audio: converted?.audio ?? buffer,
                mimetype: 'audio/ogg; codecs=opus',
                ptt: true,
                waveform: converted?.waveform,
            });
        }
    },
};
