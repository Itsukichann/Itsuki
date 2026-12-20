/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash, generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto';

import { Curve, jidDecode } from '@whiskeysockets/baileys';

import { checkCurveKey } from './curve-canonical.js';

/**
 * Canonical entitlement companion auth (Auth V2), mapped from
 * WAWebCanonicalAuthV2 / WAWebCanonicalNoiseAuthClient /
 * WAWebCanonicalGating. Two credential paths exist and are
 * mutually exclusive: V2 noise proof (challenge -> sign ->
 * token) and legacy pair-success nonce exchange, plus the
 * ent-nonce recovery peer-data path. This module only does
 * reversible steps: eligibility checks, local signing of a
 * locally generated challenge (signature discarded, never
 * sent or shown), and exact payload-shape reporting with
 * values redacted. It never requests a server challenge,
 * never posts to /auth/noise/token/ or /auth/token/, and
 * never asks the primary for a nonce, so no credential is
 * issued and nothing server-side changes.
 */

export const CANONICAL_AUTH_AB_PROPS = [
    'canonical_ent_companion_server_cached_nonce_enabled',
    'saga_message_feedback_using_canonical_ent',
];

const ASSERT_PREFIX = Buffer.from('WA:CLIENT:ASSERT:v1', 'utf8');

/**
 * @param {unknown} value - Buffer, Uint8Array, array, or base64.
 * @returns {Buffer|null} Normalized bytes.
 */
function toBuffer(value) {
    if (!value) {
        return null;
    }
    if (Buffer.isBuffer(value)) {
        return value;
    }
    if (value instanceof Uint8Array || Array.isArray(value)) {
        return Buffer.from(value);
    }
    if (typeof value === 'string') {
        return Buffer.from(value, 'base64');
    }
    if (Array.isArray(value.data)) {
        return Buffer.from(value.data);
    }
    return null;
}

/**
 * @param {Buffer} bytes - Bytes to fingerprint.
 * @returns {string} Short SHA-256 fingerprint, hex.
 */
function fingerprint(bytes) {
    return createHash('sha256').update(bytes).digest('hex').slice(0, 16);
}

/**
 * Pure eligibility verdict from already-extracted facts.
 *
 * @param {object} facts - Decoded JID and key lengths.
 * @returns {{isLid: boolean, isCompanion: boolean, eligible: boolean, reasons: string[]}} Verdict with failure reasons.
 */
export function classifyCanonicalEligibility(facts = {}) {
    const isLid = facts.server === 'lid';
    const isCompanion = typeof facts.device === 'number' && facts.device !== 0;
    const reasons = [];
    if (!isLid) {
        reasons.push('bukan LID');
    }
    if (!isCompanion) {
        reasons.push('bukan companion (device 0 atau tidak ada)');
    }
    if (facts.noisePubBytes !== 32) {
        reasons.push('noise pub bukan 32 byte');
    }
    if (facts.noisePrivBytes !== 32) {
        reasons.push('noise priv bukan 32 byte');
    }
    return {
        isLid,
        isCompanion,
        eligible: reasons.length === 0,
        reasons,
        noisePubCanonical: facts.noisePubCanonical === true,
    };
}

/**
 * WA Web makeNoiseProofKey eligibility: device JID must be a
 * companion LID and the Noise static pubkey exactly 32 bytes.
 * Read-only; only lengths and a fingerprint leave this.
 *
 * @param {object} suki - Baileys socket.
 * @returns {object} Eligibility verdict, no key material.
 */
export function canonicalAuthEligibility(suki) {
    const creds = suki?.authState?.creds ?? {};
    const meLid = creds.me?.lid ?? null;
    const decoded = meLid ? jidDecode(meLid) : null;
    const pubKey = toBuffer(creds.noiseKey?.public);
    const privKey = toBuffer(creds.noiseKey?.private);
    const noisePubCanonical = pubKey ? checkCurveKey(pubKey).canonical : false;
    const verdict = classifyCanonicalEligibility({
        server: decoded?.server,
        device: decoded?.device,
        noisePubBytes: pubKey?.length ?? 0,
        noisePrivBytes: privKey?.length ?? 0,
        noisePubCanonical,
    });
    return {
        hasDeviceLid: Boolean(meLid),
        isLid: verdict.isLid,
        isCompanion: verdict.isCompanion,
        device: decoded?.device ?? null,
        noisePubBytes: pubKey?.length ?? 0,
        noisePrivBytes: privKey?.length ?? 0,
        noisePubFingerprint: pubKey ? fingerprint(pubKey) : null,
        noisePubCanonical,
        eligible: verdict.eligible,
        reasons: verdict.reasons,
    };
}

/**
 * Sign a locally generated challenge with the real Noise
 * static key, exactly the WA Web input shape, verify it
 * locally, then discard the signature. Nothing is sent, so
 * this is reversible and issues nothing; the random local
 * challenge also makes the discarded signature useless for
 * any server challenge. Only verdicts and fingerprints of
 * the discarded bytes are returned.
 *
 * @param {object} suki - Baileys socket.
 * @returns {object} Local sign/verify verdicts.
 */
export function canonicalAuthSignLocal(suki) {
    const creds = suki?.authState?.creds ?? {};
    const pubKey = toBuffer(creds.noiseKey?.public);
    const privKey = toBuffer(creds.noiseKey?.private);
    if (pubKey?.length !== 32 || privKey?.length !== 32) {
        return { ok: false, reason: 'noise keypair tidak lengkap 32 byte' };
    }
    const challenge = randomBytes(32).toString('base64url');
    const message = Buffer.concat([ASSERT_PREFIX, Buffer.from(challenge, 'utf8')]);
    const signature = Curve.sign(privKey, message);
    const tampered = Buffer.concat([ASSERT_PREFIX, Buffer.from(`${challenge}x`, 'utf8')]);
    return {
        ok: true,
        challengeSource: 'lokal acak, bukan dari server',
        signatureBytes: signature.length,
        verifyOk: Curve.verify(pubKey, message, signature),
        tamperRejected: !Curve.verify(pubKey, tampered, signature),
        signatureFingerprint: fingerprint(signature),
        sent: false,
    };
}

/**
 * Exact wire shapes from WAWebCanonicalNoiseAuthClient and
 * WAWebCanonicalTokenExchange, values redacted. Preparing
 * these sends nothing.
 *
 * @returns {object} Payload shapes per step with risk class.
 */
export function canonicalAuthPayloadShapes() {
    return [
        {
            step: 'POST /auth/noise/challenge/',
            fields: { jid: '<deviceLid>', public_key: '<base64url noise pub 32B>' },
            risk: 'stateful, bukan kredensial: server menerbitkan challenge; bisa rate-limited',
            reversible: true,
        },
        {
            step: 'sign lokal',
            fields: { input: '"WA:CLIENT:ASSERT:v1" + challenge (UTF-8, tanpa pemisah)' },
            risk: 'nol bila tidak dikirim',
            reversible: true,
        },
        {
            step: 'POST /auth/noise/token/',
            fields: { challenge: '<challenge server>', signature: '<base64url sig 64B>' },
            risk: 'ISSUANCE: server menyimpan kredensial canonical terikat sesi ini; token tidak pernah kembali ke client',
            reversible: false,
        },
        {
            step: 'POST /auth/token/ (legacy/recovery)',
            fields: { access_token: '<atau kosong>', nonce: '<nonce>', user_id: '<fbid>', device_id: '<device>' },
            risk: 'ISSUANCE sama seperti di atas; nonce kemungkinan sekali pakai',
            reversible: false,
        },
        {
            step: 'peer data COMPANION_CANONICAL_USER_NONCE_FETCH',
            fields: {},
            risk: 'meminta HP menerbitkan nonce+fbid; throttle WA Web 4 jam; bisa forceRefresh',
            reversible: false,
        },
        {
            step: 'GraphQL xwa_canonical_user_valid',
            fields: { query: 'xwa_canonical_user_valid { success }' },
            risk: 'read-only validasi, tapi butuh sesi whatsapp_web, bukan companion',
            reversible: true,
        },
    ];
}

/**
 * @returns {object} Mock sign/verify verdicts, no key material.
 */
export function canonicalAuthMockSelfTest() {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const challenge = randomBytes(32).toString('base64url');
    const message = Buffer.concat([ASSERT_PREFIX, Buffer.from(challenge, 'utf8')]);
    const signature = sign(null, message, privateKey);
    const companion = classifyCanonicalEligibility({
        server: 'lid',
        device: 3,
        noisePubBytes: 32,
        noisePrivBytes: 32,
        noisePubCanonical: true,
    });
    const primary = classifyCanonicalEligibility({
        server: 'lid',
        device: 0,
        noisePubBytes: 32,
        noisePrivBytes: 32,
        noisePubCanonical: true,
    });
    const phoneNumber = classifyCanonicalEligibility({
        server: 's.whatsapp.net',
        device: 3,
        noisePubBytes: 32,
        noisePrivBytes: 32,
        noisePubCanonical: true,
    });
    return {
        prefix: 'WA:CLIENT:ASSERT:v1',
        challengeEncoding: 'base64url-text',
        challengeChars: challenge.length,
        signatureBytes: signature.length,
        verifyOk: verify(null, message, publicKey, signature),
        tamperRejected: !verify(
            null,
            Buffer.concat([ASSERT_PREFIX, Buffer.from(`${challenge}x`, 'utf8')]),
            publicKey,
            signature,
        ),
        wrongPrefixRejected: !verify(
            null,
            Buffer.concat([
                Buffer.from('WA:CLIENT:ASSERT:v2', 'utf8'),
                Buffer.from(challenge, 'utf8'),
            ]),
            publicKey,
            signature,
        ),
        companionEligible: companion.eligible,
        primaryRejected: !primary.eligible,
        phoneNumberRejected: !phoneNumber.eligible,
    };
}
