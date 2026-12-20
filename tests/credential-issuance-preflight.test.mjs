/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
    abPropState,
    classifyAcsIssuance,
    classifyAcsResponseShape,
    classifyCanonicalIssuance,
    classifyOhaiIssuance,
    classifyWaffleIssuance,
    credentialIssuancePreflight,
    formatPreflightVerdict,
} from '../src/lib/credential-issuance-preflight.js';

const ACS_PROJECTS = ['WA_StatusMusic'];

test('canonical key eligibility alone never makes issuance ready', () => {
    const verdict = classifyCanonicalIssuance({
        keyEligible: true,
        keyReasons: [],
        abProps: { canonical_ent_companion_server_cached_nonce_enabled: '1' },
        hasWhatsappWebSession: false,
        flowImplemented: false,
    });
    assert.equal(verdict.eligible, true);
    assert.equal(verdict.issuanceReady, false);
    assert.equal(verdict.mintAttempted, false);
    assert.equal(verdict.blockers.length, 2);
    assert.equal(abPropState('true'), 'on');
    assert.equal(abPropState('0'), 'off');
    assert.equal(abPropState(null), 'unknown');
    const unknownAb = classifyCanonicalIssuance({
        keyEligible: false,
        keyReasons: ['bukan LID'],
        abProps: { saga_message_feedback_using_canonical_ent: null },
    });
    assert.equal(unknownAb.eligible, false);
    assert.equal(unknownAb.warnings.length, 1);
});

test('acs preflight needs known project, ready socket, explicit mint', () => {
    const preflight = classifyAcsIssuance({
        project: 'WA_StatusMusic',
        knownProjects: ACS_PROJECTS,
        socketReady: true,
        explicitMintRequest: false,
    });
    assert.equal(preflight.eligible, true);
    assert.equal(preflight.issuanceReady, false);
    const explicit = classifyAcsIssuance({
        project: 'WA_StatusMusic',
        knownProjects: ACS_PROJECTS,
        socketReady: true,
        explicitMintRequest: true,
    });
    assert.equal(explicit.issuanceReady, true);
    for (const facts of [
        { project: 'WA_Unknown', socketReady: true, explicitMintRequest: true },
        { project: 'WA_StatusMusic', socketReady: false, explicitMintRequest: true },
    ]) {
        const verdict = classifyAcsIssuance({ ...facts, knownProjects: ACS_PROJECTS });
        assert.equal(verdict.eligible, false);
        assert.equal(verdict.issuanceReady, false);
    }
});

test('acs response shape requires proof sizes, echo match, unblind', () => {
    const good = classifyAcsResponseShape({
        signedBytes: 32,
        publicKeyBytes: 32,
        proofCBytes: 32,
        proofSBytes: 32,
        projectEcho: 'WA_StatusMusic',
        expectedProject: 'WA_StatusMusic',
        unblindOk: true,
    });
    assert.equal(good.ok, true);
    assert.equal(good.dleqVerified, false);
    assert.equal(good.credentialVerified, false);
    for (const patch of [
        { proofCBytes: undefined },
        { proofSBytes: 31 },
        { projectEcho: 'WA_ChannelsMusic' },
        { unblindOk: false },
        { signedBytes: 31 },
    ]) {
        const verdict = classifyAcsResponseShape({
            signedBytes: 32,
            publicKeyBytes: 32,
            proofCBytes: 32,
            proofSBytes: 32,
            projectEcho: 'WA_StatusMusic',
            expectedProject: 'WA_StatusMusic',
            unblindOk: true,
            ...patch,
        });
        assert.equal(verdict.ok, false);
        assert.equal(verdict.reasons.length >= 1, true);
    }
});

test('ohai config expiry and ids gate local seal, gateway stays blocked', () => {
    const nowSeconds = 1800000000;
    const good = classifyOhaiIssuance({
        nowSeconds,
        config: {
            ok: true,
            idsSupported: true,
            publicKeyBytes: 32,
            keyId: 7,
            expirationDate: nowSeconds + 3600,
        },
    });
    assert.equal(good.eligibleForLocalSeal, true);
    assert.equal(good.issuanceReady, false);
    assert.equal(good.blockers.length, 1);
    for (const config of [
        null,
        { ok: false, reason: 'non-json' },
        {
            ok: true,
            idsSupported: true,
            publicKeyBytes: 32,
            keyId: 7,
            expirationDate: nowSeconds + 30,
        },
        {
            ok: true,
            idsSupported: false,
            publicKeyBytes: 31,
            keyId: '',
            expirationDate: nowSeconds + 3600,
        },
    ]) {
        const verdict = classifyOhaiIssuance({ nowSeconds, config });
        assert.equal(verdict.eligibleForLocalSeal, false);
        assert.equal(verdict.issuanceReady, false);
    }
});

test('waffle and aggregate preflight never mint', () => {
    const waffle = classifyWaffleIssuance({ observedState: 'waffle-proof-present' });
    assert.equal(waffle.eligible, false);
    assert.equal(waffle.issuanceReady, false);
    const aggregate = credentialIssuancePreflight({
        canonical: { keyEligible: true, keyReasons: [] },
        acs: {
            project: 'WA_StatusMusic',
            knownProjects: ACS_PROJECTS,
            socketReady: true,
            explicitMintRequest: false,
        },
        ohai: {},
        waffle: {},
    });
    assert.deepEqual(aggregate.readySystems, []);
    assert.equal(aggregate.mintAttempted, false);
    assert.equal(aggregate.verdicts.length, 4);
    const lines = formatPreflightVerdict(aggregate.verdicts[0]);
    assert.equal(lines.some((line) => line.includes('tidak ada token')), true);
});
