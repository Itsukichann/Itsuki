/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHmac, hkdfSync } from 'node:crypto';

/**
 * Content binding (RCAT) for URL messages, WA Web's
 * WAWebMsgRcatUtils. Baileys 7.2.4 has no content_binding code.
 * For a sent URL chat message, each recipient user gets an
 * 8-byte binding: the nonce key is HKDF-SHA256 with a zero salt,
 * the message secret as input key material, and info
 * stanzaId + fromJid + toJid + "Rcat" (32 bytes out); the
 * binding is HMAC-SHA256 under that nonce key over the content
 * id, truncated to 8 bytes. The content id is the matched URL
 * text, or just the video id for a YouTube URL. On the wire the
 * sender's own binding rides as a message-level
 * sender_content_binding node and each recipient's binding
 * inside that recipient's to node as content_binding; the relay
 * patch in scripts/patch-baileys-viewonce.js attaches both.
 * These helpers are the same derivation for tests and tooling.
 */

const YOUTUBE_ID_REGEX = /(?:youtube\.com\/(?:watch\?[^#]*v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/;

/**
 * Content id bytes for a matched URL, WA Web's rule.
 *
 * @param {string} matchedText - URL text matched in the message.
 * @returns {Buffer | undefined} Content id bytes.
 */
export function contentIdBytes(matchedText) {
    if (!matchedText) {
        return undefined;
    }
    const youtube = YOUTUBE_ID_REGEX.exec(matchedText);
    return Buffer.from(youtube ? youtube[1] : matchedText);
}

/**
 * Per-recipient RCAT nonce key.
 *
 * @param {object} opts - Derivation inputs.
 * @param {Buffer} opts.messageSecret - Message secret bytes.
 * @param {string} opts.stanzaId - Message stanza id.
 * @param {string} opts.fromJid - Sender user JID (LID form in WA Web).
 * @param {string} opts.toJid - Recipient user JID (LID form in WA Web).
 * @returns {Buffer} Thirty-two byte nonce key.
 */
export function deriveRcatNonce({ messageSecret, stanzaId, fromJid, toJid }) {
    const info = Buffer.from(`${stanzaId}${fromJid}${toJid}Rcat`);
    return Buffer.from(hkdfSync('sha256', messageSecret, Buffer.alloc(32), info, 32));
}

/**
 * Eight-byte content binding for one recipient.
 *
 * @param {object} opts - Derivation inputs.
 * @param {Buffer} opts.messageSecret - Message secret bytes.
 * @param {string} opts.stanzaId - Message stanza id.
 * @param {string} opts.fromJid - Sender user JID.
 * @param {string} opts.toJid - Recipient user JID.
 * @param {string} opts.matchedText - URL text matched in the message.
 * @returns {Buffer | undefined} Binding bytes.
 */
export function contentBinding({ messageSecret, stanzaId, fromJid, toJid, matchedText }) {
    const contentId = contentIdBytes(matchedText);
    if (!contentId || !messageSecret) {
        return undefined;
    }
    const nonce = deriveRcatNonce({ messageSecret, stanzaId, fromJid, toJid });
    return createHmac('sha256', nonce).update(contentId).digest().subarray(0, 8);
}
