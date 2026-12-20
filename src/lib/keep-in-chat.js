/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { generateWAMessageFromContent, proto } from '@whiskeysockets/baileys';

/**
 * Keep-in-chat for disappearing messages. Baileys 7.2.4 knows
 * the proto (keepInChatMessage, KeepType) and hides decrypt
 * failures for it, but has no send API. The shape follows WA
 * Web's WAWebGenerateKeepInChatMessageProto: the kept
 * message's key, the keep type, and the sender timestamp.
 * Eligibility follows WAWebKeepInChatMsgUtils: only ephemeral
 * messages can be kept, and never view-once, instant, album,
 * revoked, sticker, or GIF messages (those keep through the
 * star path in the app, not keep-for-all).
 */

const INELIGIBLE_FIELDS = [
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'instantImageMessage',
    'instantVideoMessage',
    'albumMessage',
    'stickerMessage',
    'lottieStickerMessage',
    'audioStickerMessage',
];

function unwrapEphemeral(message) {
    let content = message;
    let ephemeral = false;
    for (let depth = 0; depth < 4 && content; depth += 1) {
        if (content.ephemeralMessage?.message) {
            ephemeral = true;
            content = content.ephemeralMessage.message;
            continue;
        }
        break;
    }
    return { content, ephemeral };
}

function contextExpiration(content) {
    for (const value of Object.values(content ?? {})) {
        const expiration = value?.contextInfo?.expiration;
        if (typeof expiration === 'number' && expiration > 0) {
            return expiration;
        }
    }
    return undefined;
}

/**
 * Whether a message can be kept in chat for everyone.
 *
 * @param {object} message - Message protobuf content.
 * @returns {{ok: boolean, reason?: string}} Verdict.
 */
export function keepEligibility(message) {
    if (!message || typeof message !== 'object') {
        return { ok: false, reason: 'Pesan yang di-reply tidak terbaca.' };
    }
    const { content, ephemeral } = unwrapEphemeral(message);
    if (!content) {
        return { ok: false, reason: 'Pesan yang di-reply tidak terbaca.' };
    }
    for (const field of INELIGIBLE_FIELDS) {
        if (content[field] || message[field]) {
            return { ok: false, reason: 'Pesan jenis itu tidak bisa di-keep untuk semua (view-once, instant, album, dan sticker dikecualikan WhatsApp).' };
        }
    }
    if (content.protocolMessage?.type === proto.Message.ProtocolMessage.Type.REVOKE) {
        return { ok: false, reason: 'Pesan yang sudah dihapus tidak bisa di-keep.' };
    }
    if (content.videoMessage?.gifPlayback || content.imageMessage?.gifPlayback) {
        return { ok: false, reason: 'GIF tidak bisa di-keep untuk semua; di aplikasi GIF disimpan lewat bintang.' };
    }
    if (!ephemeral && !contextExpiration(content)) {
        return { ok: false, reason: 'Pesan itu bukan pesan disappearing, jadi tidak perlu di-keep.' };
    }
    return { ok: true };
}

/**
 * Build the keepInChatMessage content for a kept message key.
 *
 * @param {object} key - Kept message key.
 * @param {boolean} keep - True to keep for all, false to undo.
 * @param {number} [timestampMs] - Sender timestamp, defaults to now.
 * @returns {object} Message content ready to relay.
 */
export function buildKeepInChatContent(key, keep, timestampMs = Date.now()) {
    const keptKey = {
        remoteJid: key.remoteJid,
        fromMe: key.fromMe === true,
        id: key.id,
    };
    if (key.participant) {
        keptKey.participant = key.participant;
    }
    return {
        keepInChatMessage: {
            key: keptKey,
            keepType: keep ? proto.KeepType.KEEP_FOR_ALL : proto.KeepType.UNDO_KEEP_FOR_ALL,
            timestampMs,
        },
    };
}

/**
 * Send a keep or unkeep for a message in its chat.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Chat JID.
 * @param {object} key - Kept message key.
 * @param {boolean} keep - True to keep for all, false to undo.
 * @param {object} [store] - Bot store, to persist the sent message.
 * @returns {Promise<object>} Sent message.
 */
export async function sendKeepInChat(suki, jid, key, keep, store) {
    const message = generateWAMessageFromContent(
        jid,
        buildKeepInChatContent(key, keep),
        { userJid: suki.user.id },
    );
    await suki.relayMessage(jid, message.message, { messageId: message.key.id });
    try {
        store?.putMessage?.(message);
    } catch {
        // Persisting the keep marker is best-effort.
    }
    return message;
}
