/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import {
    getReportingTokenContentByVersion,
    getReportingTokenKey,
} from '@whiskeysockets/baileys/lib/Utils/reporting-utils.js';

/**
 * Reporting token for encrypted addons, from the inner
 * plaintext, following WAWebAddonEncryption.encryptAddOn and
 * WAWebReportingTokenUtils.genReportingToken.
 *
 * WA Web computes reportingTokenContentInfo over the encoded
 * inner Message only for comment, event edit, message edit,
 * poll edit, and poll add option; reaction, poll vote, and
 * event response get no token. The stanza token is then
 * HMAC-SHA256 truncated to 16 bytes over that content, keyed
 * by HKDF over the addon message secret with stanzaId (the
 * addon stanza's own id), sender = own LID user JID, and
 * remote = chat JID.
 *
 * The secret is the one WA Web stores on the encrypted addon
 * msgData: the parent message secret for edits (poll, event,
 * message), and the addon's own message secret for comment
 * and poll add option, which the sender also embeds in the
 * inner messageContextInfo so the receiver can validate
 * (WAWebCommentUtils, WAWebPollAddOptionDecryptedMsgDataConversion).
 *
 * Version and hybrid promotion mirror
 * calculateSenderReportingTokenContent: content at the AB
 * version, promoted to v3 only when the v2 content is empty
 * and hybrid mode is on; version 0 or empty content means no
 * token. Token values are never logged here.
 */

export const ADDON_REPORTING_KINDS = new Set([
    'comment',
    'event-edit',
    'message-edit',
    'poll-edit',
    'poll-add-option',
]);

function senderState(version, hybrid) {
    const state = globalThis.__itsukiReportingToken ?? {};
    return {
        version: Number.isInteger(version)
            ? version
            : Number.isInteger(state.version) ? state.version : 2,
        hybrid: hybrid === undefined ? state.hybrid === true : hybrid === true,
    };
}

/**
 * Reporting content of an inner addon plaintext.
 *
 * @param {object} options
 * @param {string} options.kind - One of ADDON_REPORTING_KINDS.
 * @param {Buffer} options.innerPlaintext - Encoded inner Message.
 * @param {number} [options.version] - AB sender version override.
 * @param {boolean} [options.hybrid] - AB hybrid override.
 * @returns {{content: Buffer, version: number} | null} Content and version used.
 */
export function addonReportingContent({ kind, innerPlaintext, version, hybrid }) {
    if (!ADDON_REPORTING_KINDS.has(kind) || !innerPlaintext?.length) {
        return null;
    }
    const state = senderState(version, hybrid);
    if (state.version <= 0) {
        return null;
    }
    let content = getReportingTokenContentByVersion(innerPlaintext, state.version);
    let usedVersion = state.version;
    if (!content?.length && state.version < 3 && state.hybrid) {
        content = getReportingTokenContentByVersion(innerPlaintext, 3);
        usedVersion = 3;
    }
    return content?.length ? { content: Buffer.from(content), version: usedVersion } : null;
}

/**
 * Reporting token bytes for an inner addon plaintext.
 *
 * @param {object} options
 * @param {string} options.kind - One of ADDON_REPORTING_KINDS.
 * @param {Buffer} options.innerPlaintext - Encoded inner Message.
 * @param {Buffer} options.messageSecret - Secret described above.
 * @param {string} options.stanzaId - Addon stanza message id.
 * @param {string} options.senderJid - Own LID user JID.
 * @param {string} options.remoteJid - Chat JID.
 * @param {number} [options.version] - AB sender version override.
 * @param {boolean} [options.hybrid] - AB hybrid override.
 * @returns {{token: Buffer, version: number, contentBytes: number} | null}
 */
export function addonReportingToken({
    kind,
    innerPlaintext,
    messageSecret,
    stanzaId,
    senderJid,
    remoteJid,
    version,
    hybrid,
}) {
    if (!messageSecret?.length || !stanzaId || !senderJid || !remoteJid) {
        return null;
    }
    const info = addonReportingContent({ kind, innerPlaintext, version, hybrid });
    if (!info) {
        return null;
    }
    const key = getReportingTokenKey(messageSecret, stanzaId, senderJid, remoteJid);
    const token = createHmac('sha256', key).update(info.content).digest().subarray(0, 16);
    return { token: Buffer.from(token), version: info.version, contentBytes: info.content.length };
}

/**
 * The <reporting> stanza node for an addon, or null when WA
 * Web would send none.
 *
 * @param {object} options - Same options as addonReportingToken.
 * @returns {object | null} Binary node for additionalNodes.
 */
export function addonReportingNode(options) {
    const result = addonReportingToken(options);
    if (!result) {
        return null;
    }
    return {
        tag: 'reporting',
        attrs: {},
        content: [{
            tag: 'reporting_token',
            attrs: { v: String(result.version) },
            content: result.token,
        }],
    };
}

/**
 * Validate a received addon reporting token against the
 * decrypted inner plaintext, the receiver half of
 * WAWebHandleMsgValidate.validateAndProcessAddonReportingTokenInfo.
 * Content is recomputed at the received version exactly, with
 * no hybrid promotion.
 *
 * @param {object} options
 * @param {string} options.kind - One of ADDON_REPORTING_KINDS.
 * @param {Buffer} options.innerPlaintext - Decrypted inner Message.
 * @param {Buffer} options.messageSecret - Secret described above.
 * @param {string} options.stanzaId - Addon stanza message id.
 * @param {string[]} options.senderJids - Candidate sender JIDs.
 * @param {string[]} options.remoteJids - Candidate remote JIDs.
 * @param {number} options.version - Received token version.
 * @param {Buffer} options.token - Received 16-byte token.
 * @returns {{valid: boolean, reason?: string, contentBytes?: number}}
 */
export function validateAddonReportingToken({
    kind,
    innerPlaintext,
    messageSecret,
    stanzaId,
    senderJids,
    remoteJids,
    version,
    token,
}) {
    if (!ADDON_REPORTING_KINDS.has(kind)) {
        return { valid: false, reason: 'unsupported-kind' };
    }
    if (!messageSecret?.length) {
        return { valid: false, reason: 'missing-message-secret' };
    }
    if (!token || Buffer.from(token).length !== 16) {
        return { valid: false, reason: 'malformed-token' };
    }
    const content = getReportingTokenContentByVersion(innerPlaintext, version);
    if (!content?.length) {
        return {
            valid: false,
            reason: version > 3 ? 'unsupported-version' : 'empty-content',
        };
    }
    for (const senderJid of senderJids ?? []) {
        for (const remoteJid of remoteJids ?? []) {
            const key = getReportingTokenKey(messageSecret, stanzaId, senderJid, remoteJid);
            const expected = createHmac('sha256', key).update(content).digest().subarray(0, 16);
            if (timingSafeEqual(expected, Buffer.from(token))) {
                return { valid: true, contentBytes: content.length };
            }
        }
    }
    return {
        valid: false,
        reason: version > 3 ? 'unsupported-version' : 'mismatch',
        contentBytes: content.length,
    };
}
