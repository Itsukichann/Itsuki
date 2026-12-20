/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHmac } from 'node:crypto';
import {
    getReportingTokenContentByVersion,
    getReportingTokenKey,
} from '@whiskeysockets/baileys/lib/Utils/reporting-utils.js';

/**
 * Receiver-side reporting token validation, WA Web's
 * validateReportingTokenInfo reduced to the cryptographic
 * check: recompute the franked content at the received
 * version (v2 inclusion list, v3 exclusion list, both from
 * the patched Baileys reporting-utils), derive the HKDF key
 * from the message secret for each candidate sender/remote
 * JID pair, and compare the 16-byte HMAC. Log-only by design;
 * WA Web drops only under server reject policy plus its AB
 * drop switch, which defaults off.
 */

/**
 * @param {object} options
 * @param {Buffer} options.messageBytes - Encoded Message proto.
 * @param {Buffer} options.messageSecret - Message secret.
 * @param {string} options.stanzaId - Message id.
 * @param {string[]} options.senderJids - Candidate sender JIDs.
 * @param {string[]} options.remoteJids - Candidate remote JIDs.
 * @param {number} options.version - Received token version.
 * @param {Buffer} options.token - Received 16-byte token.
 * @returns {{valid: boolean, reason?: string, contentBytes?: number}}
 */
export function validateReportingToken({
    messageBytes,
    messageSecret,
    stanzaId,
    senderJids,
    remoteJids,
    version,
    token,
}) {
    if (!messageSecret) {
        return { valid: false, reason: 'missing-message-secret' };
    }
    if (!token || Buffer.from(token).length !== 16) {
        return { valid: false, reason: 'malformed-token' };
    }
    const content = getReportingTokenContentByVersion(messageBytes, version);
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
            if (expected.equals(Buffer.from(token))) {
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

/**
 * Status reporting-token drop decision, WA Web
 * WAWebStatusReportingTokenDrop reduced to its policy:
 * drop only a proven mismatch when both the server reject
 * policy and the AB drop switch are on. Missing secret,
 * malformed or unsupported tokens are uncertainty, never a
 * drop, so a status is not hidden on a guess.
 *
 * @param {object} options
 * @param {{valid: boolean, reason?: string}} options.verdict - validateReportingToken result.
 * @param {boolean} [options.serverRejectPolicy] - Server reject policy state.
 * @param {boolean} [options.abDropEnabled] - AB drop switch state.
 * @returns {{action: 'keep'|'drop'|'observe', reason: string}} Decision.
 */
export function statusReportingTokenDecision({ verdict, serverRejectPolicy, abDropEnabled }) {
    if (verdict?.valid) {
        return { action: 'keep', reason: 'token-valid' };
    }
    if (verdict?.reason !== 'mismatch') {
        return { action: 'observe', reason: verdict?.reason ?? 'unknown' };
    }
    if (serverRejectPolicy && abDropEnabled) {
        return { action: 'drop', reason: 'mismatch-under-reject-policy' };
    }
    return { action: 'observe', reason: 'mismatch-policy-off' };
}

/**
 * Group-history reporting-token validation is observe-only:
 * WA Web validates history-sync group messages against the
 * token, but a mismatch here can also mean the history
 * bundle predates the current secret, so nothing is dropped
 * or hidden on this verdict alone.
 *
 * @param {object} options - Same shape as validateReportingToken.
 * @returns {{action: 'observe', valid: boolean, reason?: string}} Observation.
 */
export function validateGroupHistoryReportingToken(options) {
    const verdict = validateReportingToken(options);
    return { action: 'observe', ...verdict };
}

/**
 * @returns {object} Mock decision table, no key material.
 */
export function reportingValidateMockSelfTest() {
    const mismatch = { valid: false, reason: 'mismatch' };
    return {
        validKept: statusReportingTokenDecision({ verdict: { valid: true } }).action === 'keep',
        mismatchPolicyOffObserved: statusReportingTokenDecision({ verdict: mismatch }).action === 'observe',
        mismatchPolicyOnDropped: statusReportingTokenDecision({
            verdict: mismatch,
            serverRejectPolicy: true,
            abDropEnabled: true,
        }).action === 'drop',
        uncertaintyNeverDropped: statusReportingTokenDecision({
            verdict: { valid: false, reason: 'missing-message-secret' },
            serverRejectPolicy: true,
            abDropEnabled: true,
        }).action === 'observe',
    };
}
