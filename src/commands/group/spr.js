/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    generateWAMessageContent,
    generateWAMessageFromContent,
    jidDecode,
    normalizeMessageContent,
} from '@whiskeysockets/baileys';
import { sendSelectiveGroupMessage } from '../../lib/selective-relay.js';

const MEDIA_KINDS = new Set(['image', 'video', 'audio', 'sticker', 'document']);

/**
 * Send a private message to one group member. The message is relayed
 * with a sender key that only the target's devices receive, so other
 * members get an unreadable stanza and see nothing. Example use of
 * the selective relay library. Text and media both work: caption the
 * media with the command, or reply to media while mentioning the
 * target.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {object} [opts.suki] - Baileys socket.
 * @param {object} [opts.store] - Bot store, for the identity-cutoff gate.
 * @param {string} [opts.text] - Text after the command name.
 * @param {string} [opts.prefix] - Command prefix for the usage line.
 */
export async function runSpr(m, { suki, store, text = '', prefix = '.' }) {
    const mention = m.mentions?.[0];
    const body = text.replace(/@\d+/g, '').trim();
    let media = null;
    try {
        media = await m.downloadMedia();
    } catch {
        media = null;
    }
    const hasMedia = media && MEDIA_KINDS.has(media.type);
    const target = mention || (hasMedia ? null : m.quoted?.sender);
    if (!target || (!body && !hasMedia)) {
        await m.reply(`Cara pakai: ${prefix}spr @orang teks, reply pesan orangnya lalu ${prefix}spr teks, atau kirim media dengan caption ${prefix}spr @orang.`);
        return;
    }
    const metadata = await suki.groupMetadata(m.chat);
    const targetIdentity = jidDecode(target);
    const isMember = metadata.participants.some((participant) => [
        participant.id,
        participant.lid,
        participant.phoneNumber,
    ].some((field) => {
        const identity = field ? jidDecode(field) : null;
        return identity
            && identity.server === targetIdentity?.server
            && identity.user === targetIdentity?.user;
    }));
    if (!isMember) {
        await m.reply('Targetnya bukan anggota grup ini.');
        return;
    }
    const label = `Pesan rahasia dari ${m.pushName || 'seseorang'}`;
    let anyContent;
    if (hasMedia) {
        anyContent = { [media.type]: media.media };
        const original = normalizeMessageContent(m.message?.message)
            || normalizeMessageContent(m.quoted?.message)
            || {};
        if (media.type === 'audio') {
            if (original.audioMessage?.ptt) {
                anyContent.ptt = true;
                anyContent.mimetype = media.mimetype || 'audio/ogg; codecs=opus';
            } else {
                anyContent.mimetype = 'audio/mp4';
            }
        } else if (media.type === 'document') {
            anyContent.mimetype = media.mimetype || 'application/octet-stream';
            anyContent.fileName = original.documentMessage?.fileName || 'file';
            anyContent.caption = body ? `${label}: ${body}` : label;
        } else if (media.type !== 'sticker') {
            if (media.type === 'video' && original.videoMessage?.gifPlayback) {
                anyContent.gifPlayback = true;
            }
            anyContent.caption = body ? `${label}: ${body}` : label;
        }
    } else {
        anyContent = { conversation: `${label}: ${body}` };
    }
    const protoContent = hasMedia
        ? await generateWAMessageContent(anyContent, {
            upload: suki.waUploadToServer,
            jid: m.chat,
        })
        : anyContent;
    const content = generateWAMessageFromContent(m.chat, protoContent, {
        userJid: suki.user.id,
    }).message;
    try {
        await sendSelectiveGroupMessage(suki, m.chat, content, { include: [target], store });
    } catch (error) {
        if (String(error?.message ?? '').includes('cutoff')) {
            await m.reply(error.message);
            return;
        }
        throw error;
    }
    await m.react('✅').catch(() => {});
}

export default {
    name: 'spr',
    description: 'Pesan rahasia ke satu anggota grup, anggota lain tidak bisa membaca.',
    category: 'group',
    groupOnly: true,
    cooldown: 10000,
    run: runSpr,
};
