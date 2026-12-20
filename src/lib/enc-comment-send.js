/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { randomBytes } from 'node:crypto';

/**
 * Encrypted comment send with a local preflight. The send
 * itself already exists (sendEncComment in addon-send.js,
 * surfaced as .comment) and is reused unchanged; Baileys
 * 7.2.4 messageSecretCrypto provides the Enc Comment addon
 * encrypt/decrypt pair. The gap built here is proving, before
 * anything is relayed, that the parent secret and the
 * original/addon sender pair actually round-trip: encrypt a
 * probe plaintext and decrypt it back with the same pair. A
 * failed preflight sends nothing. The probe uses a fresh IV
 * and is never transmitted.
 */

export const ENC_COMMENT_MAX_TEXT = 4096;

function plainJid(jid) {
    return typeof jid === 'string' ? jid.replace(/:\d+@/, '@') : undefined;
}

/**
 * Validate comment inputs before any crypto or relay.
 *
 * @param {object} input - Parent key, secret, and text.
 * @returns {string} Trimmed text.
 */
export function validateEncComment({ parentKey, secret, text }) {
    if (!parentKey?.id || !parentKey?.remoteJid) {
        throw new Error('kunci pesan induk tidak lengkap');
    }
    if (!(secret instanceof Uint8Array) || secret.length !== 32) {
        throw new Error('message secret induk harus 32 byte');
    }
    const trimmed = String(text ?? '').trim();
    if (!trimmed) {
        throw new Error('teks komentar kosong');
    }
    if (trimmed.length > ENC_COMMENT_MAX_TEXT) {
        throw new Error(`teks komentar melebihi ${ENC_COMMENT_MAX_TEXT} karakter`);
    }
    return trimmed;
}

/**
 * Local encrypt/decrypt round-trip for the Enc Comment pair.
 *
 * @param {object} crypto - Baileys messageSecretCrypto (injected for tests).
 * @param {object} input - Secret, parent id, sender pair.
 * @returns {boolean} True when the probe authenticates back.
 */
export function encCommentPreflight(crypto, { secret, parentId, originalSender, addonSender }) {
    const probe = Buffer.from('itsuki-enc-comment-preflight');
    const iv = randomBytes(12);
    const pair = { originalSender, addonSender };
    const encPayload = crypto.encryptAddon(probe, secret, iv, parentId, pair, 'Enc Comment');
    const result = crypto.decryptAddon(encPayload, iv, secret, parentId, [pair], 'Enc Comment');
    return Buffer.from(result.plaintext).equals(probe);
}

/**
 * Preflight, then send through the existing addon sender.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Chat JID.
 * @param {object} parentKey - Commented message key.
 * @param {Buffer} secret - Parent message secret.
 * @param {string} text - Comment body.
 * @param {object} [ctx] - Store and quoted sender for author resolution.
 * @param {object} [deps] - Injected crypto/sender for tests.
 * @returns {Promise<object>} Sent message plus preflight verdict.
 */
export async function sendEncCommentChecked(suki, jid, parentKey, secret, text, ctx = {}, deps = {}) {
    const trimmed = validateEncComment({ parentKey, secret, text });
    const crypto = deps.crypto
        ?? (await import('@whiskeysockets/baileys')).messageSecretCrypto;
    const addonSender = plainJid(suki.user?.lid ?? suki.user?.id);
    const originalSender = plainJid(ctx.quotedSender ?? parentKey.participant ?? jid);
    if (!addonSender || !originalSender) {
        throw new Error('identitas pengirim belum diketahui');
    }
    const preflightOk = encCommentPreflight(crypto, {
        secret,
        parentId: parentKey.id,
        originalSender,
        addonSender,
    });
    if (!preflightOk) {
        throw new Error('preflight Enc Comment gagal, komentar tidak dikirim');
    }
    const send = deps.send
        ?? (await import('./addon-send.js')).sendEncComment;
    const message = await send(suki, jid, parentKey, secret, trimmed, ctx);
    return { message, preflightOk };
}
