/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { downloadMediaMessage } from '@whiskeysockets/baileys';
import { sendPoll } from '../../lib/send-poll.js';

const MAX_IMAGE_OPTIONS = 12;

function albumImageChildren(m, store) {
    const quoted = m.quoted?.message;
    if (!quoted?.albumMessage || !m.quoted?.key?.id) {
        return null;
    }
    return (store?.listMessages(m.chat, 200) ?? [])
        .filter((child) => child.message?.messageContextInfo?.messageAssociation?.parentMessageKey?.id === m.quoted.key.id
            && child.message.imageMessage)
        .reverse();
}

/**
 * Create a poll whose options can hide actions: voting a label
 * runs its action as a message from the voter. Format:
 * `.poll Judul | Text1=.ping | Text2=.menu`; an option without
 * `=aksi` votes as plain text. An option whose value is an image
 * URL, `.poll Judul | Nama=https://... | Nama2=https://...`,
 * becomes an image poll; every option needs an image then.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {string} [opts.text] - Everything after the command.
 * @param {import('../../store/index.js').StoreHandle} [opts.store] - Store holding the action mapping.
 * @param {string} [opts.prefix] - Command prefix for the usage line.
 */
export default {
    name: 'poll',
    aliases: [],
    description: 'Buat poll yang opsinya bisa menjalankan perintah saat dipilih.',
    category: 'general',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, { text = '', store, prefix = '.', suki } = {}) {
        const albumChildren = albumImageChildren(m, store);
        if (albumChildren) {
            if (albumChildren.length < 2) {
                await m.reply('Foto album ini tidak ketemu di store. Kirim albumnya lagi, lalu reply dengan .poll Judul.');
                return;
            }
            try {
                const [title, ...labels] = text.split('|').map((part) => part.trim());
                const options = [];
                for (const [index, child] of albumChildren.slice(0, MAX_IMAGE_OPTIONS).entries()) {
                    const image = await downloadMediaMessage(child, 'buffer', {});
                    const caption = child.message.imageMessage.caption?.trim();
                    options.push({ label: labels[index] || caption || `Foto ${index + 1}`, image });
                }
                await sendPoll({
                    send: (content) => m.reply(content),
                    store,
                    name: title || 'Pilih satu',
                    options,
                    upload: suki.waUploadToServer,
                });
            } catch (error) {
                await m.reply(`Gagal membuat poll: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
            }
            return;
        }
        const parts = text.split('|').map((part) => part.trim()).filter(Boolean);
        const [name, ...optionParts] = parts;
        const options = optionParts.map((part) => {
            const eq = part.indexOf('=');
            if (eq === -1) {
                return { label: part };
            }
            const value = part.slice(eq + 1).trim();
            if (/^https?:\/\//i.test(value)) {
                return { label: part.slice(0, eq).trim(), imageUrl: value };
            }
            return {
                label: part.slice(0, eq).trim(),
                action: value,
            };
        }).filter((option) => option.label);
        if (!name || options.length < 2) {
            await m.reply(`Cara pakai: ${prefix}poll Judul | Text1=${prefix}ping | Text2=${prefix}menu`);
            return;
        }
        const imageOptions = options.filter((option) => option.imageUrl);
        if (imageOptions.length > 0 && imageOptions.length !== options.length) {
            await m.reply('Poll gambar: semua opsi harus pakai link gambar.');
            return;
        }
        try {
            for (const option of imageOptions) {
                const response = await fetch(option.imageUrl);
                if (!response.ok) {
                    throw new Error(`gambar ${option.label} gagal diunduh (${response.status})`);
                }
                option.image = Buffer.from(await response.arrayBuffer());
                delete option.imageUrl;
            }
            await sendPoll({
                send: (content) => m.reply(content),
                store,
                name,
                options,
                upload: suki.waUploadToServer,
            });
        } catch (error) {
            await m.reply(`Gagal membuat poll: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        }
    },
};
