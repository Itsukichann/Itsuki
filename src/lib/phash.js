/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';

/**
 * Participant hash (phash) exactly as WA Web's WAWebPhashUtils.
 *
 * Baileys 7.2.4 generateParticipantHashV2 differs in both input
 * format and truncation: it hashes the participant JID strings
 * as given and keeps 6 base64 characters, while WA Web formats
 * every participant as user.0:device@server and keeps the
 * base64 of the first 6 digest bytes (8 characters). The
 * server compares the ack phash against the WA Web form and
 * WA Web resends on mismatch (WAWebSendGroupSkmsgJob), so the
 * Baileys form can never match a server ack.
 *
 * WA Web sends phashV2 on group and broadcast stanzas over the
 * fanout device list plus the sender's own device LID, and
 * validates incoming peer-broadcast hashes with phashV3 when
 * the received value carries the 3: prefix, phashV2 otherwise
 * (WAWebHandleMsgValidate.validateBclHash, which drops on
 * mismatch). Neither form dedupes; duplicates hash as given.
 */

function parseParticipant(jid) {
    const match = /^([^@:.]+)(?:\.\d+)?(?::(\d+))?@(.+)$/.exec(String(jid ?? ''));
    if (!match) {
        throw new Error(`participant JID tidak valid: ${jid}`);
    }
    return {
        user: match[1],
        device: match[2] === undefined ? 0 : Number(match[2]),
        server: match[3] === 'c.us' ? 's.whatsapp.net' : match[3],
    };
}

function digest(participants, format, version) {
    const joined = participants.map((jid) => format(parseParticipant(jid))).sort().join('');
    const hash = createHash('sha256').update(joined, 'utf8').digest();
    return `${version}:${hash.subarray(0, 6).toString('base64')}`;
}

/**
 * WA Web phashV2: user.0:device@server, legacy server names.
 *
 * @param {string[]} participants - Participant device or user JIDs.
 * @returns {string} Hash with the 2: prefix.
 */
export function phashV2(participants) {
    return digest(
        participants,
        ({ user, device, server }) => `${user}.0:${device}@${server}`,
        2,
    );
}

/**
 * WA Web phashV3: user:device@server, device always explicit.
 *
 * @param {string[]} participants - Participant device or user JIDs.
 * @returns {string} Hash with the 3: prefix.
 */
export function phashV3(participants) {
    return digest(
        participants,
        ({ user, device, server }) => `${user}:${device}@${server}`,
        3,
    );
}

/**
 * Baileys 7.2.4 generateParticipantHashV2, kept only so the
 * difference against the WA Web form stays measurable. The
 * input array is copied before sorting; Baileys sorts in place.
 *
 * @param {string[]} participants - Participant JIDs as given.
 * @returns {string} Hash with the 2: prefix and 6 characters.
 */
export function baileysPhashV2(participants) {
    const joined = [...participants].sort().join('');
    const hash = createHash('sha256').update(joined, 'utf8').digest('base64');
    return `2:${hash.slice(0, 6)}`;
}

/**
 * Validate a received broadcast/group phash against the known
 * audience, following WAWebHandleMsgValidate.validateBclHash:
 * the 3: prefix selects phashV3, the 2: prefix phashV2. The
 * caller decides whether a mismatch drops the message (WA Web
 * drops peer broadcasts) or only logs it (group ack resend).
 *
 * @param {string} received - Received phash attribute value.
 * @param {string[]} participants - Audience the hash should cover.
 * @returns {{valid: boolean, version?: number, computed?: string, reason?: string}}
 */
export function validatePhash(received, participants) {
    if (typeof received !== 'string' || received === '') {
        return { valid: false, reason: 'missing-phash' };
    }
    if (!participants?.length) {
        return { valid: false, reason: 'empty-audience' };
    }
    let version;
    let computed;
    if (received.startsWith('3:')) {
        version = 3;
        computed = phashV3(participants);
    } else if (received.startsWith('2:')) {
        version = 2;
        computed = phashV2(participants);
    } else {
        return { valid: false, reason: 'unsupported-version' };
    }
    return computed === received
        ? { valid: true, version, computed }
        : { valid: false, version, computed, reason: 'mismatch' };
}
