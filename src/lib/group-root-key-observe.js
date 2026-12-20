/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash, createPrivateKey, createPublicKey, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Passive group root key observation. WhatsApp distributes a
 * per-group root key (32 bytes, the seed membership-form crypto
 * derives from) through protocol messages: GROUP_ROOT_KEY_REQUEST
 * (42), MEMBERSHIP_FORM_KEY_FINGERPRINT_VERIFICATION (43), and
 * GROUP_ROOT_KEY_SHARE (44), plus a legacy top-level
 * groupRootKeyShare field. WA Web detects them in
 * WAWebGroupRootKeyProtocolMsgDetection and parses shares in
 * WAWebParseGroupRootKeyProtocolMsg: keys[] entries carry a
 * numeric-string keyId (0..4294967295), a 32-byte groupRootKey,
 * and createdTimestampMs; a request carries one keyId; a
 * fingerprint verification carries requestId, keyId, and
 * keyFingerprint bytes.
 *
 * The protococktail proto the bot ships carries the three type
 * enum values and the payload fields (groupRootKeyShare,
 * groupRootKeyRequest, membershipFormKeyFingerprintVerification),
 * so a share payload can survive decoding. This module records
 * that the message arrived (kind, group, sender, time) and, when
 * a payload is present, its metadata: keyIds, entry counts,
 * validity against WA Web's rules, and a short SHA-256
 * fingerprint per key. Raw key bytes are never stored, logged,
 * or replied, and nothing is ever sent in response: no request
 * is answered and no fingerprint is verified. Detection also
 * follows WA Web in rejecting a message carrying any other
 * non-null top-level field, so an ordinary message that merely
 * embeds one of these payloads is not misclassified. Validated
 * share metadata ingest lives in group-root-key-ingest.js.
 */

const TYPE_KINDS = {
    42: 'request',
    43: 'fingerprint',
    44: 'share',
};

const ALLOWED_TOP_LEVEL_FIELDS = new Set([
    '$$unknownFieldCount',
    'groupRootKeyShare',
    'messageContextInfo',
    'protocolMessage',
]);

const ROOT_KEY_BYTES = 32;
const MAX_KEY_ID = 4294967295;
const MAX_ENTRIES = 512;

const OBSERVATIONS_SETTING = 'group-root-key-observations';
const OBSERVATIONS_MAX = 100;

function parseKeyId(value) {
    if (typeof value === 'number') {
        return Number.isInteger(value) && value >= 0 && value <= MAX_KEY_ID
            ? value
            : undefined;
    }
    if (typeof value !== 'string' || !/^\d{1,10}$/.test(value)) {
        return undefined;
    }
    const parsed = Number(value);
    return parsed <= MAX_KEY_ID ? parsed : undefined;
}

function bytesOf(value) {
    if (value instanceof Uint8Array) {
        return value;
    }
    if (typeof value === 'string' && value.length > 0) {
        try {
            return Buffer.from(value, 'base64');
        } catch {
            return undefined;
        }
    }
    if (value && typeof value === 'object' && value.type === 'Buffer'
        && Array.isArray(value.data)) {
        return Buffer.from(value.data);
    }
    return undefined;
}

function fingerprintOf(bytes) {
    return createHash('sha256').update(bytes).digest('hex').slice(0, 16);
}

function shareMetadata(share) {
    const keys = Array.isArray(share?.keys) ? share.keys.slice(0, MAX_ENTRIES) : [];
    const entries = [];
    let validEntries = 0;
    for (const entry of keys) {
        const keyId = parseKeyId(entry?.keyId);
        const rootKey = bytesOf(entry?.groupRootKey);
        const valid = keyId !== undefined && rootKey?.byteLength === ROOT_KEY_BYTES;
        if (valid) {
            validEntries += 1;
        }
        entries.push({
            keyId: keyId ?? null,
            valid,
            ...(valid ? { fingerprint: fingerprintOf(rootKey) } : {}),
            ...(Number.isFinite(Number(entry?.createdTimestampMs))
                && entry?.createdTimestampMs != null
                ? { createdTimestampMs: Number(entry.createdTimestampMs) }
                : {}),
        });
    }
    return {
        payloadPresent: share != null,
        entries: keys.length,
        validEntries,
        keyIds: entries.map((entry) => entry.keyId).filter((id) => id !== null),
        entryDetails: entries.slice(0, 10),
    };
}

/**
 * Classify one incoming message as a group root key protocol
 * message, following WAWebGroupRootKeyProtocolMsgDetection:
 * a protocolMessage of type 42/43/44, or the legacy top-level
 * groupRootKeyShare field when no protocolMessage is present.
 *
 * @param {object} message - Full WAMessage ({key, message, ...}).
 * @returns {object | undefined} Observation metadata, never key bytes.
 */
export function classifyGroupRootKey(message) {
    const content = message?.message;
    if (!content || typeof content !== 'object') {
        return undefined;
    }
    const hasForeignField = Object.entries(content).some(
        ([name, value]) => value != null && !ALLOWED_TOP_LEVEL_FIELDS.has(name),
    );
    if (hasForeignField) {
        return undefined;
    }
    const protocol = content.protocolMessage;
    if (protocol == null) {
        if (content.groupRootKeyShare == null) {
            return undefined;
        }
        return { kind: 'share', type: 44, legacyField: true, ...shareMetadata(content.groupRootKeyShare) };
    }
    const type = Number(protocol.type);
    const kind = TYPE_KINDS[type];
    if (!kind) {
        return undefined;
    }
    if (kind === 'share') {
        return { kind, type, legacyField: false, ...shareMetadata(protocol.groupRootKeyShare) };
    }
    if (kind === 'request') {
        const request = protocol.groupRootKeyRequest;
        return {
            kind,
            type,
            legacyField: false,
            payloadPresent: request != null,
            keyIds: [parseKeyId(request?.keyId)].filter((id) => id !== undefined),
        };
    }
    const verification = protocol.membershipFormKeyFingerprintVerification;
    const keyFingerprint = bytesOf(verification?.keyFingerprint);
    return {
        kind,
        type,
        legacyField: false,
        payloadPresent: verification != null,
        keyIds: [parseKeyId(verification?.keyId)].filter((id) => id !== undefined),
        hasRequestId: verification?.requestId != null,
        ...(keyFingerprint
            ? {
                keyFingerprintBytes: keyFingerprint.byteLength,
                keyFingerprintIsSha256Length: keyFingerprint.byteLength === 32,
                keyFingerprintHash: fingerprintOf(keyFingerprint),
            }
            : {}),
    };
}

function readObservations(store) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(OBSERVATIONS_SETTING) ?? '[]');
        return Array.isArray(parsed) ? parsed.filter((entry) => entry && typeof entry === 'object') : [];
    } catch {
        return [];
    }
}

/**
 * Record one observation in the store ring. Metadata only:
 * group, sender, kind, keyIds, counts, fingerprints. Dedupe by
 * chat + message id so a replayed upsert does not double-count.
 *
 * @param {object} store - Bot store facade.
 * @param {object} message - Full WAMessage.
 * @param {object} classification - classifyGroupRootKey result.
 * @returns {boolean} True when recorded.
 */
export function recordGroupRootKeyObservation(store, message, classification) {
    if (!classification || !message?.key?.remoteJid || !message?.key?.id) {
        return false;
    }
    const dedupe = `${message.key.remoteJid}\n${message.key.id}`;
    const entries = readObservations(store).filter((entry) => entry.dedupe !== dedupe);
    entries.push({
        dedupe,
        at: Date.now(),
        chat: message.key.remoteJid,
        sender: message.key.participant ?? message.key.remoteJid,
        fromMe: message.key.fromMe === true,
        ...classification,
    });
    try {
        store?.setSetting?.(
            OBSERVATIONS_SETTING,
            JSON.stringify(entries.slice(-OBSERVATIONS_MAX)),
        );
        return true;
    } catch {
        return false;
    }
}

/**
 * Newest-first recorded observations.
 *
 * @param {object} store - Bot store facade.
 * @param {number} [limit] - Maximum entries to return.
 * @returns {object[]} Observations, newest first.
 */
export function listGroupRootKeyObservations(store, limit = 20) {
    return readObservations(store).slice(-Math.max(1, limit)).reverse();
}

/**
 * Drop recorded observations for one group, used when this
 * account leaves or is removed from it.
 *
 * @param {object} store - Bot store facade.
 * @param {string} groupJid - Group JID.
 * @returns {number} Observations removed.
 */
export function forgetGroupRootKeyObservations(store, groupJid) {
    const entries = readObservations(store);
    const kept = entries.filter((entry) => entry.chat !== groupJid);
    try {
        store?.setSetting?.(OBSERVATIONS_SETTING, JSON.stringify(kept));
    } catch {
        return 0;
    }
    return entries.length - kept.length;
}

export const ROOT_KEY_AB_PROPS = [
    'group_enc_key_enabled',
    'group_enc_key_key_history_share_enabled',
    'group_enc_key_key_request_throttle_seconds',
    'group_enc_key_key_request_initial_delay_seconds',
    'group_enc_key_key_history_retention_seconds',
    'group_membership_form_setting_enabled',
    'group_membership_form_key_fingerprint_send_enabled',
];

const DAY_SECONDS = 86400;

/**
 * Interpret the numeric root key AB props with
 * WAWebGroupRootKeyGatingUtils clamping, reporting only.
 * Absent or invalid throttle/delay values fall back to
 * 4 hours and clamp to 15 minutes..1 day; retention 0
 * means WA Web returns null, invalid or negative falls
 * back to 90 days, and other values clamp to 1 day..1 year.
 * Nothing here enables a request or a share.
 *
 * @param {object} values - Raw AB values by prop name.
 * @returns {object} Effective seconds, or null retention.
 */
export function interpretRootKeyGating(values = {}) {
    const requestWindowSeconds = (value) => {
        const parsed = Number(value);
        if (value == null || !Number.isFinite(parsed) || parsed <= 0) {
            return 4 * 3600;
        }
        return Math.min(Math.max(parsed, 15 * 60), DAY_SECONDS);
    };
    const retentionValue = values.group_enc_key_key_history_retention_seconds;
    const retentionParsed = Number(retentionValue);
    let retentionSeconds;
    if (retentionValue != null && retentionParsed === 0) {
        retentionSeconds = null;
    } else if (retentionValue == null || !Number.isFinite(retentionParsed)
        || retentionParsed < 0) {
        retentionSeconds = 90 * DAY_SECONDS;
    } else {
        retentionSeconds = Math.min(
            Math.max(retentionParsed, DAY_SECONDS),
            365 * DAY_SECONDS,
        );
    }
    return {
        requestThrottleSeconds: requestWindowSeconds(
            values.group_enc_key_key_request_throttle_seconds,
        ),
        requestInitialDelaySeconds: requestWindowSeconds(
            values.group_enc_key_key_request_initial_delay_seconds,
        ),
        keyHistoryRetentionSeconds: retentionSeconds,
    };
}

const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

function deriveMockGroupPublicKey(rootKey, info = 'group_root_key_public_v1') {
    const seed = Buffer.from(hkdfSync(
        'sha256',
        rootKey,
        Buffer.alloc(0),
        Buffer.from(info, 'utf8'),
        32,
    ));
    try {
        const privateKey = createPrivateKey({
            key: Buffer.concat([X25519_PKCS8_PREFIX, seed]),
            format: 'der',
            type: 'pkcs8',
        });
        const spki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
        return Buffer.from(spki.subarray(spki.length - 32));
    } finally {
        seed.fill(0);
    }
}

/**
 * Local mock only: WAWebGroupRootKeyCrypto derives a
 * 32-byte seed via HKDF info group_root_key_public_v1 and
 * feeds it to X25519 keypairFromSecretKey, so the public
 * key is the X25519 public key of that seed, not the HKDF
 * output itself. The membership-form DH key uses the
 * separate info group_root_key_membership_form_x25519_v1;
 * its ML-KEM sibling is deliberately not derived. No real
 * root key is read, stored, answered, or sent; no MEX.
 *
 * @returns {object} Mock verdicts, no key material.
 */
export function rootKeyMockSelfTest() {
    const mockRootKey = randomBytes(ROOT_KEY_BYTES);
    const expected = deriveMockGroupPublicKey(mockRootKey);
    const matchingCandidate = deriveMockGroupPublicKey(mockRootKey);
    const mismatchedCandidate = deriveMockGroupPublicKey(randomBytes(ROOT_KEY_BYTES));
    const membershipFormCandidate = deriveMockGroupPublicKey(
        mockRootKey,
        'group_root_key_membership_form_x25519_v1',
    );
    const truncatedCandidate = matchingCandidate.subarray(0, 16);
    const validate = (candidate) => candidate.length === expected.length
        && timingSafeEqual(candidate, expected);
    return {
        info: 'group_root_key_public_v1',
        derivation: 'hkdf-seed+x25519',
        derivedBytes: expected.length,
        matchAccepted: validate(matchingCandidate),
        mismatchRejected: !validate(mismatchedCandidate),
        truncatedRejected: !validate(truncatedCandidate),
        domainSeparated: !validate(membershipFormCandidate),
    };
}
