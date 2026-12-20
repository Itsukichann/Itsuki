/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';

import {
    canonicalAuthMockSelfTest,
    classifyCanonicalEligibility,
} from '../src/lib/canonical-auth.js';
import {
    analyzeVoipEncStanzas,
    srtpMockSelfTest,
} from '../src/lib/galaxy-flow-crypto.js';
import {
    groupRootKeyIngestMockSelfTest,
    validateGroupRootKeyShare,
} from '../src/lib/group-root-key-ingest.js';
import {
    classifyGroupRootKey,
    interpretRootKeyGating,
    rootKeyMockSelfTest,
} from '../src/lib/group-root-key-observe.js';
import {
    classifyPasskeyEnrollment,
    parsePasskeyProbeResponse,
    passkeyMockSelfTest,
    redactPasskeyStanza,
} from '../src/lib/passkey-probe.js';

test('root key detection rejects foreign top-level fields', () => {
    const share = {
        message: {
            protocolMessage: {
                type: 44,
                groupRootKeyShare: {
                    keys: [{ keyId: '7', groupRootKey: randomBytes(32) }],
                },
            },
            messageContextInfo: {},
        },
    };
    assert.equal(classifyGroupRootKey(share)?.kind, 'share');
    const foreign = {
        message: { ...share.message, conversation: 'halo' },
    };
    assert.equal(classifyGroupRootKey(foreign), undefined);
    const fingerprint = classifyGroupRootKey({
        message: {
            protocolMessage: {
                type: 43,
                membershipFormKeyFingerprintVerification: {
                    keyId: '7',
                    requestId: 'mock',
                    keyFingerprint: randomBytes(32),
                },
            },
        },
    });
    assert.equal(fingerprint?.keyFingerprintIsSha256Length, true);
});

test('root key gating interpretation clamps like WA Web', () => {
    assert.deepEqual(interpretRootKeyGating({}), {
        requestThrottleSeconds: 4 * 3600,
        requestInitialDelaySeconds: 4 * 3600,
        keyHistoryRetentionSeconds: 90 * 86400,
    });
    assert.deepEqual(interpretRootKeyGating({
        group_enc_key_key_request_throttle_seconds: '60',
        group_enc_key_key_request_initial_delay_seconds: '999999',
        group_enc_key_key_history_retention_seconds: '0',
    }), {
        requestThrottleSeconds: 900,
        requestInitialDelaySeconds: 86400,
        keyHistoryRetentionSeconds: null,
    });
    assert.equal(
        interpretRootKeyGating({
            group_enc_key_key_history_retention_seconds: '999999999',
        }).keyHistoryRetentionSeconds,
        365 * 86400,
    );
});

test('root key mock derives X25519 public key with domain separation', () => {
    const result = rootKeyMockSelfTest();
    assert.equal(result.derivation, 'hkdf-seed+x25519');
    assert.equal(result.matchAccepted, true);
    assert.equal(result.mismatchRejected, true);
    assert.equal(result.truncatedRejected, true);
    assert.equal(result.domainSeparated, true);
});

test('root key ingest cap keeps first entry and highest keyIds', () => {
    const capped = validateGroupRootKeyShare({
        keys: Array.from({ length: 400 }, (_, index) => ({
            keyId: String(index),
            groupRootKey: randomBytes(32),
        })),
    });
    assert.equal(capped.entries.length, 366);
    assert.equal(capped.entries[0].keyId, 0);
    assert.equal(capped.entries[0].isFirstEntry, true);
    assert.equal(capped.entries.some((entry) => entry.keyId === 399), true);
    assert.equal(capped.entries.some((entry) => entry.keyId === 1), false);
    assert.equal(capped.droppedEntries, 34);
    const mock = groupRootKeyIngestMockSelfTest();
    assert.equal(Object.values(mock).every(Boolean), true);
});

test('passkey metadata keeps enums and counts, never credential values', () => {
    const options = Buffer.from(JSON.stringify({
        challenge: 'mock-challenge-value',
        rpId: 'mock.example',
        timeout: 60000,
        userVerification: 'preferred',
        allowCredentials: [{
            type: 'public-key',
            id: 'mock-credential-id',
            transports: ['internal', 'hybrid', 'bukan-transport'],
        }],
        extensions: { mockExtension: true },
    }), 'utf8');
    const parsed = parsePasskeyProbeResponse({
        tag: 'iq',
        attrs: {},
        content: [{ tag: 'passkey_request_options', attrs: {}, content: options }],
    });
    assert.equal(parsed.hasChallenge, true);
    assert.equal(parsed.hasRpId, true);
    assert.equal(parsed.timeoutMs, 60000);
    assert.equal(parsed.userVerification, 'preferred');
    assert.deepEqual(parsed.transports, ['hybrid', 'internal']);
    const serialized = JSON.stringify(parsed);
    assert.equal(serialized.includes('mock-challenge-value'), false);
    assert.equal(serialized.includes('mock-credential-id'), false);
    assert.equal(serialized.includes('mock.example'), false);
    const redacted = JSON.stringify(redactPasskeyStanza({
        tag: 'iq',
        attrs: { webauthn_assertion: 'mock-secret', prologue_payload: 'mock-secret' },
        content: [{ tag: 'passkey_request_options', attrs: {}, content: options }],
    }));
    assert.equal(redacted.includes('mock-secret'), false);
    assert.equal(redacted.includes('mock-challenge-value'), false);
    assert.equal(Object.values(passkeyMockSelfTest()).every(Boolean), true);
});

test('passkey enrollment is refused and prologue children are redacted', () => {
    const verdict = classifyPasskeyEnrollment();
    assert.equal(verdict.enrollmentProven, false);
    assert.equal(verdict.action, 'refuse');
    assert.equal(verdict.sendsIq, false);
    assert.equal(verdict.reasons.length >= 3, true);
    const redacted = JSON.stringify(redactPasskeyStanza({
        tag: 'iq',
        attrs: { type: 'set', xmlns: 'md' },
        content: [{
            tag: 'passkey_prologue',
            attrs: {},
            content: [
                { tag: 'credential_id', attrs: {}, content: Buffer.from('mock-credential-id') },
                { tag: 'webauthn_assertion', attrs: {}, content: Buffer.from('mock-assertion') },
                { tag: 'prologue_payload', attrs: {}, content: Buffer.from('mock-payload') },
                { tag: 'pairing_handoff_proof', attrs: {}, content: Buffer.from('mock-proof') },
            ],
        }],
    }));
    for (const secret of ['mock-credential-id', 'mock-assertion', 'mock-payload', 'mock-proof']) {
        assert.equal(redacted.includes(secret), false);
    }
    const oversized = parsePasskeyProbeResponse({
        tag: 'iq',
        attrs: {},
        content: [{
            tag: 'passkey_request_options',
            attrs: {},
            content: Buffer.from(JSON.stringify({
                challenge: 'mock-challenge-value',
                'kunci aneh!': true,
                padding: 'x'.repeat(5000),
            })),
        }],
    });
    assert.equal(oversized.withinWaWebRange, false);
    assert.equal(oversized.jsonKeys, undefined);
});

test('canonical mock mirrors signlocal shape and eligibility cases', () => {
    const mock = canonicalAuthMockSelfTest();
    assert.equal(mock.challengeEncoding, 'base64url-text');
    assert.equal(mock.verifyOk, true);
    assert.equal(mock.tamperRejected, true);
    assert.equal(mock.wrongPrefixRejected, true);
    assert.equal(mock.companionEligible, true);
    assert.equal(mock.primaryRejected, true);
    assert.equal(mock.phoneNumberRejected, true);
    const shortKey = classifyCanonicalEligibility({
        server: 'lid',
        device: 3,
        noisePubBytes: 31,
        noisePrivBytes: 32,
        noisePubCanonical: true,
    });
    assert.equal(shortKey.eligible, false);
    assert.equal(shortKey.reasons.length, 1);
});

test('voip enc observation tallies enum metadata without decrypting', () => {
    const summary = analyzeVoipEncStanzas([{
        timestamp: 1000,
        node: {
            tag: 'call',
            attrs: { 'call-id': 'mock-call', _direction: 'in' },
            content: [{
                tag: 'offer',
                attrs: {},
                content: [
                    {
                        tag: 'enc',
                        attrs: { type: 'pkmsg', count: '2', session_type: 'default' },
                        content: randomBytes(48),
                    },
                    { tag: 'device-identity', attrs: {}, content: randomBytes(32) },
                ],
            }],
        },
    }, {
        timestamp: 2000,
        node: {
            tag: 'call',
            attrs: { 'call-id': 'mock-call' },
            content: [{
                tag: 'enc_rekey',
                attrs: { type: 'msg', count: '1' },
                content: randomBytes(48),
            }],
        },
    }]);
    assert.equal(summary.total, 2);
    assert.deepEqual(summary.encTypes, { pkmsg: 1, msg: 1 });
    assert.deepEqual(summary.sessionTypes, { default: 1 });
    assert.equal(summary.deviceIdentityPresent, 1);
    assert.equal(summary.retryCountMax, 2);
    assert.equal(summary.distinctCallIds, 1);
    assert.equal(JSON.stringify(summary).includes('mock-call'), false);
    const mock = srtpMockSelfTest();
    assert.equal(mock.packetBytes, mock.headerBytes + mock.cipherBytes + mock.authTagBytes);
    assert.equal(mock.roundtripOk, true);
    assert.equal(mock.rocRolloverOk, true);
    assert.equal(mock.authOk, true);
    assert.equal(mock.tamperRejected, true);
    assert.equal(mock.headerTamperRejected, true);
    assert.equal(mock.truncatedRejected, true);
    assert.equal(mock.wrongKeyRejected, true);
    assert.equal(mock.wrongSsrcRejected, true);
    assert.equal(mock.replayRejected, true);
    assert.equal(mock.tamperDoesNotPoisonReplay, true);
    assert.equal(mock.outOfOrderOk, true);
    assert.equal(mock.tooOldRejected, true);
    assert.equal(mock.ivUniquePerPacket, true);
});
