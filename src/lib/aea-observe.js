/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';

import {
    Curve,
    getBinaryNodeChild,
    getBinaryNodeChildBuffer,
    getBinaryNodeChildren,
    jidNormalizedUser,
} from '@whiskeysockets/baileys';

import { resolveForms } from './security-code.js';

/**
 * Passive AEA (account encryption attestation) observation.
 * WA Web learns hybrid/non-E2EE account state from gossip in
 * messageContextInfo: accountEncryptionAttestation (field 18,
 * only ever asserts hybrid/non-E2EE) and
 * deviceListMetadata.senderAccountType. Baileys 7.2.4 has no
 * AEA code. This records metadata only; nothing is enforced,
 * answered, or stored as key material.
 */

const SETTING = 'aea-observations';
const MAX_ENTRIES = 100;
const ATTESTATION_LABELS = { 0: 'e2ee', 1: 'hybrid_e2ee', 2: 'non_e2ee' };
const ADV_LABELS = { 0: 'e2ee', 1: 'hosted', 2: 'non_e2ee' };

function fingerprint(value) {
    if (!value) {
        return undefined;
    }
    return createHash('sha256').update(Buffer.from(value)).digest('hex').slice(0, 16);
}

function claimOf(label) {
    if (!label || label === 'e2ee') {
        return undefined;
    }
    return label === 'hosted' ? 'hybrid_e2ee' : label;
}

/**
 * @param {object} message - Raw WAMessage.
 * @returns {object | undefined} AEA classification, metadata only.
 */
export function classifyAea(message) {
    const info = message?.message?.messageContextInfo;
    if (!info) {
        return undefined;
    }
    const attestation = info.accountEncryptionAttestation;
    const dlm = info.deviceListMetadata;
    if (!attestation && !dlm) {
        return undefined;
    }
    const attestationType = attestation?.accountType;
    const senderType = dlm?.senderAccountType;
    const receiverType = dlm?.receiverAccountType;
    const fromAttestation = claimOf(ATTESTATION_LABELS[attestationType]);
    const fromIcdc = dlm ? claimOf(ADV_LABELS[senderType ?? 0]) : undefined;
    return {
        attestationAccountType: attestationType,
        attestationLabel: ATTESTATION_LABELS[attestationType],
        senderAccountType: senderType,
        senderLabel: ADV_LABELS[senderType ?? 0],
        receiverAccountType: receiverType,
        receiverLabel: receiverType === undefined ? undefined : ADV_LABELS[receiverType],
        fromAttestation,
        fromIcdc,
        carriersAgree: !fromAttestation || !fromIcdc || fromAttestation === fromIcdc,
        deviceListMetadataVersion: info.deviceListMetadataVersion,
        senderTimestamp: dlm?.senderTimestamp ? Number(dlm.senderTimestamp) : undefined,
        senderKeyIndexesCount: dlm?.senderKeyIndexes?.length ?? 0,
        senderKeyHashBytes: dlm?.senderKeyHash ? Buffer.from(dlm.senderKeyHash).length : 0,
        senderKeyHashFingerprint: fingerprint(dlm?.senderKeyHash),
        associatedPrimaryIdentityKeyBytes: info.associatedPrimaryIdentityKey
            ? Buffer.from(info.associatedPrimaryIdentityKey).length
            : 0,
        associatedPrimaryIdentityKeyFingerprint: fingerprint(info.associatedPrimaryIdentityKey),
        teeBotMetadataBytes: info.teeBotMetadata ? Buffer.from(info.teeBotMetadata).length : 0,
    };
}

/**
 * @param {object} store - Bot store.
 * @param {object} message - Raw WAMessage.
 * @param {object} classification - From classifyAea.
 * @returns {boolean} True when newly recorded.
 */
export function recordAeaObservation(store, message, classification) {
    if (!store?.getSetting || !store?.setSetting) {
        return false;
    }
    const key = message?.key ?? {};
    const dedupe = `${key.remoteJid ?? ''}\n${key.id ?? ''}`;
    let entries = [];
    try {
        entries = JSON.parse(store.getSetting(SETTING) || '[]');
    } catch {
        entries = [];
    }
    if (!Array.isArray(entries) || entries.some((entry) => entry.dedupe === dedupe)) {
        return false;
    }
    entries.push({
        dedupe,
        at: Date.now(),
        chat: key.remoteJid,
        sender: key.participant ?? key.remoteJid,
        fromMe: !!key.fromMe,
        isGroup: String(key.remoteJid ?? '').endsWith('@g.us'),
        ...classification,
    });
    store.setSetting(SETTING, JSON.stringify(entries.slice(-MAX_ENTRIES)));
    return true;
}

/**
 * @param {object} store - Bot store.
 * @param {number} [limit] - Newest entries to return.
 * @returns {object[]} Observations, newest first.
 */
export function listAeaObservations(store, limit = 20) {
    try {
        const entries = JSON.parse(store?.getSetting?.(SETTING) || '[]');
        return Array.isArray(entries) ? entries.slice(-limit).reverse() : [];
    } catch {
        return [];
    }
}

/**
 * AEA attestation verification in a pre-key response, WA Web's
 * WAWebAeaKeyResponseRules.verifyAeaSignedClaim. The bundle
 * carries a non_e2ee_attestation element (account_type attr
 * hybrid_e2ee or non_e2ee, value child 1-32 bytes, signature
 * child 64 bytes; WASmaxInPreKeysNonE2EEAttestationMixin) or a
 * force_override_e2ee_state element. The value is a
 * NonE2EEAttestation protobuf (field 1: accountType enum
 * 0 e2ee, 1 hybrid_e2ee, 2 non_e2ee; WAWebProtobufsAea.pb) and
 * the signature is Curve25519 over [6, 7] || value under the
 * peer primary identity key. Baileys 7.2.4 has no AEA code; its
 * Curve.verify is the same Signal-variant check WA Web runs
 * through WAWebCryptoCurve25519VerifySignature. Read-only here:
 * a verdict is reported, nothing is stored or enforced, and an
 * absent attestation is reported as absent, never as e2ee proof.
 */

const AEA_SIGNATURE_PREFIX = Buffer.from([6, 7]);
const AEA_CLAIMED_STATES = { hybrid_e2ee: 1, non_e2ee: 2 };
const AEA_STATE_LABELS = { 0: 'e2ee', 1: 'hybrid_e2ee', 2: 'non_e2ee' };
const QUERY_TIMEOUT_MS = 20000;

function childBuffer(node, tag) {
    const child = getBinaryNodeChild(node, tag);
    if (Buffer.isBuffer(child?.content)) {
        return child.content;
    }
    if (child?.content instanceof Uint8Array) {
        return Buffer.from(child.content);
    }
    return getBinaryNodeChildBuffer(node, tag);
}

/**
 * Parse AEA evidence from one bundle node (the user node of a
 * key bundle, or a device node of a key_fetch response; WA Web
 * parses the same mixin group in both places).
 *
 * @param {object} node - Bundle user or device node.
 * @returns {object} {kind: 'absent' | 'force_override' | 'signed_claim' | 'malformed', ...} evidence.
 */
export function parseAeaEvidence(node) {
    const attestation = getBinaryNodeChild(node, 'non_e2ee_attestation');
    const forceOverride = getBinaryNodeChild(node, 'force_override_e2ee_state');
    if (!attestation && !forceOverride) {
        return { kind: 'absent' };
    }
    if (forceOverride && !attestation) {
        return { kind: 'force_override' };
    }
    if (forceOverride && attestation) {
        return { kind: 'malformed', failure: 'malformed_attestation' };
    }
    const claimedLabel = attestation.attrs?.account_type;
    const payload = childBuffer(attestation, 'value');
    const signature = childBuffer(attestation, 'signature');
    if (!(claimedLabel in AEA_CLAIMED_STATES)
        || !payload || payload.length < 1 || payload.length > 32
        || !signature || signature.length !== 64) {
        return { kind: 'malformed', failure: 'malformed_attestation' };
    }
    return {
        kind: 'signed_claim',
        claimedState: AEA_CLAIMED_STATES[claimedLabel],
        claimedLabel,
        payload,
        signature,
    };
}

function decodeNonE2eeAttestation(payload) {
    let accountType;
    let unknownFieldCount = 0;
    let offset = 0;
    while (offset < payload.length) {
        let tag = 0;
        let shift = 0;
        let byte;
        do {
            if (offset >= payload.length || shift > 28) {
                return { decodeFailed: true };
            }
            byte = payload[offset];
            offset += 1;
            tag |= (byte & 0x7f) << shift;
            shift += 7;
        } while (byte & 0x80);
        const field = tag >>> 3;
        const wireType = tag & 7;
        if (wireType === 0) {
            let value = 0;
            shift = 0;
            do {
                if (offset >= payload.length || shift > 28) {
                    return { decodeFailed: true };
                }
                byte = payload[offset];
                offset += 1;
                value |= (byte & 0x7f) << shift;
                shift += 7;
            } while (byte & 0x80);
            if (field === 1) {
                accountType = value;
            } else {
                unknownFieldCount += 1;
            }
        } else if (wireType === 2) {
            let length = 0;
            shift = 0;
            do {
                if (offset >= payload.length || shift > 28) {
                    return { decodeFailed: true };
                }
                byte = payload[offset];
                offset += 1;
                length |= (byte & 0x7f) << shift;
                shift += 7;
            } while (byte & 0x80);
            if (offset + length > payload.length) {
                return { decodeFailed: true };
            }
            offset += length;
            unknownFieldCount += 1;
        } else if (wireType === 5) {
            offset += 4;
            unknownFieldCount += 1;
        } else if (wireType === 1) {
            offset += 8;
            unknownFieldCount += 1;
        } else {
            return { decodeFailed: true };
        }
        if (offset > payload.length) {
            return { decodeFailed: true };
        }
    }
    return { accountType, unknownFieldCount };
}

function normalizePrimaryKey(key) {
    if (!key) {
        return undefined;
    }
    let buff = Buffer.from(key);
    if (buff.length === 33 && buff[0] === 5) {
        buff = buff.subarray(1);
    }
    return buff.length === 32 ? buff : undefined;
}

/**
 * Verify one signed AEA claim exactly as WA Web does, including
 * its failure names. No state is stored or enforced.
 *
 * @param {object} claim - Signed claim from parseAeaEvidence.
 * @param {Buffer | Uint8Array} primaryIdentityKey - Peer primary identity public key, 32 or 33 bytes.
 * @returns {{verified: boolean, accountState?: number, accountLabel?: string, failure?: string}} Verdict.
 */
export function verifyAeaSignedClaim(claim, primaryIdentityKey) {
    const fail = (failure) => ({ verified: false, failure });
    if (!claim || claim.kind !== 'signed_claim') {
        return fail('malformed_attestation');
    }
    if (claim.signature.length !== 64) {
        return fail('malformed_attestation');
    }
    const decoded = decodeNonE2eeAttestation(claim.payload);
    if (decoded.decodeFailed) {
        return fail('decode_failed');
    }
    if (decoded.accountType === undefined) {
        return fail(claim.payload.length > 0 && decoded.unknownFieldCount === 0
            ? 'unrecognized_account_type'
            : 'invalid_account_type');
    }
    if (decoded.accountType === 0) {
        return fail('invalid_account_type');
    }
    if (!(decoded.accountType in AEA_STATE_LABELS)) {
        return fail('unrecognized_account_type');
    }
    if (decoded.accountType !== claim.claimedState) {
        return fail('stanza_protobuf_type_mismatch');
    }
    const primaryKey = normalizePrimaryKey(primaryIdentityKey);
    if (!primaryKey) {
        return fail('primary_key_missing');
    }
    const message = Buffer.concat([AEA_SIGNATURE_PREFIX, claim.payload]);
    let valid = false;
    try {
        valid = Curve.verify(primaryKey, message, Buffer.from(claim.signature));
    } catch {
        valid = false;
    }
    if (!valid) {
        return fail('signature_invalid');
    }
    return {
        verified: true,
        accountState: decoded.accountType,
        accountLabel: AEA_STATE_LABELS[decoded.accountType],
    };
}

/**
 * Build the read-only pre-key bundle fetch iq for one user, the
 * same stanza Baileys' assertSessions sends (iq get, xmlns
 * encrypt, key > user), without creating a session from it.
 *
 * @param {object} opts - Stanza options.
 * @param {string} opts.id - Iq stanza id.
 * @param {string} opts.jid - Wire user JID, LID form preferred.
 * @returns {object} Binary node ready for suki.query.
 */
export function buildAeaBundleStanza(opts) {
    return {
        tag: 'iq',
        attrs: {
            id: opts.id,
            type: 'get',
            xmlns: 'encrypt',
            to: 's.whatsapp.net',
        },
        content: [{
            tag: 'key',
            attrs: {},
            content: [{
                tag: 'user',
                attrs: { jid: opts.jid },
            }],
        }],
    };
}

/**
 * Fetch one peer bundle read-only and verify its AEA evidence
 * against the bundle identity key, which for a user bundle is
 * the peer primary identity. Fetching may consume one one-time
 * pre-key for that user on the server, as any bundle fetch does.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} targetJid - Peer user JID, PN or LID form.
 * @returns {Promise<object>} Evidence kind, verdict, and metadata only.
 */
export async function fetchAeaAttestation(suki, targetJid) {
    const forms = await resolveForms(suki, targetJid);
    const wireJid = jidNormalizedUser(forms.lid ?? forms.pn ?? targetJid);
    const result = await suki.query(buildAeaBundleStanza({
        id: suki.generateMessageTag(),
        jid: wireJid,
    }), QUERY_TIMEOUT_MS);
    const list = getBinaryNodeChild(result, 'list');
    const user = getBinaryNodeChildren(list, 'user')[0];
    if (!user) {
        return { wireJid, kind: 'no_bundle' };
    }
    const error = getBinaryNodeChild(user, 'error');
    if (error) {
        return {
            wireJid,
            kind: 'error',
            error: {
                code: Number(error.attrs?.code) || undefined,
                text: error.attrs?.text,
            },
        };
    }
    const identity = childBuffer(user, 'identity');
    const evidence = parseAeaEvidence(user);
    const report = {
        wireJid,
        kind: evidence.kind,
        identityBytes: identity?.length ?? 0,
        identityFingerprint: fingerprint(identity),
        childTags: (Array.isArray(user.content) ? user.content : [])
            .map((child) => child?.tag)
            .filter(Boolean),
    };
    if (evidence.kind === 'signed_claim') {
        report.claimedLabel = evidence.claimedLabel;
        report.payloadBytes = evidence.payload.length;
        report.verdict = verifyAeaSignedClaim(evidence, identity);
    } else if (evidence.kind === 'malformed') {
        report.verdict = { verified: false, failure: evidence.failure };
    }
    return report;
}
