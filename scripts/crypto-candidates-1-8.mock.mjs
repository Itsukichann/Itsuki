/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import assert from 'node:assert/strict';
import { createHash, hkdfSync, randomBytes } from 'node:crypto';

import { macShapeOf, shadowDecodePage } from '../src/lib/app-state-mac-shadow.js';
import { crlFreshness, queryBotCrlStatus } from '../src/lib/bot-crl-query.js';
import { encCommentPreflight, sendEncCommentChecked, validateEncComment } from '../src/lib/enc-comment-send.js';
import { decryptMediaWithHkdfFallback, hkdfFallbackSelfTest, hkdfInfoCandidates } from '../src/lib/media-hkdf-fallback.js';
import { classifyMexPhoneTc, fetchMexPhoneTcStatus } from '../src/lib/mex-phone-tc.js';
import { createOfflineDeviceObserver, scanOfflineDeviceNotifications } from '../src/lib/offline-device-deferral.js';
import {
    comparePreKeyDigest,
    fetchPreKeyDigestComparison,
    localDigestCandidates,
} from '../src/lib/prekey-digest-compare.js';
import { createRetryPendingHolder, retryPendingMock } from '../src/lib/retry-pending-holder.js';

const fakeHkdf = (key, length, { info }) => Buffer.from(
    hkdfSync('sha256', key, Buffer.alloc(0), Buffer.from(info), length));

// 1: pre-key digest full comparison, read-only.
{
    const identity = randomBytes(32);
    const signed = randomBytes(32);
    const creds = {
        signedIdentityKey: { public: identity },
        signedPreKey: { keyId: 7, keyPair: { public: signed }, signature: randomBytes(64) },
        registrationId: 42,
    };
    const serverDigest = createHash('sha256').update(identity).update(signed).digest();
    const verdict = comparePreKeyDigest(serverDigest, localDigestCandidates(creds));
    assert.equal(verdict.verdict, 'match');
    assert.equal(verdict.matched, 'sha256(identity||signedPreKey)');
    assert.equal(comparePreKeyDigest(randomBytes(32), localDigestCandidates(creds)).verdict, 'indeterminate');
    assert.equal(comparePreKeyDigest(undefined, []).verdict, 'no-digest-bytes');
    let queries = 0;
    const suki = {
        authState: { creds },
        generateMessageTag: () => 'mock-tag',
        query: async (node) => {
            queries += 1;
            assert.equal(node.attrs.xmlns, 'encrypt');
            assert.equal(node.content[0].tag, 'digest');
            return { content: [{ tag: 'digest', attrs: {}, content: serverDigest }] };
        },
        uploadPreKeys: async () => assert.fail('read-only path must never upload'),
    };
    const fetched = await fetchPreKeyDigestComparison(suki);
    assert.equal(fetched.verdict, 'match');
    assert.equal(queries, 1);
    console.log('1 prekey digest compare: ok');
}

// 2: app-state MAC shadow-observe.
{
    const record = (fill) => ({
        index: { blob: Buffer.alloc(32, fill) },
        value: { blob: Buffer.alloc(80, fill) },
        keyId: { id: Buffer.alloc(4, fill) },
    });
    assert.deepEqual(macShapeOf([record(1), { index: { blob: Buffer.alloc(3) } }]),
        { records: 2, wellFormed: 1, malformed: 1 });
    const page = {
        snapshot: { version: { version: 5 }, records: [record(1), record(2), record(3)] },
        patches: [],
    };
    const baileys = {
        isMissingKeyError: () => false,
        decodeSyncdSnapshot: async (name, snapshot, getKey, min, validateMacs) => ({
            mutationMap: validateMacs ? { a: {}, b: {} } : { a: {}, b: {}, c: {} },
        }),
    };
    const report = await shadowDecodePage(baileys, 'regular_low', page, async () => undefined);
    assert.equal(report.decodedWithMac, 2);
    assert.equal(report.decodedWithoutMac, 3);
    assert.equal(report.macRejected, 1);
    assert.equal(report.snapshotMac, 'cocok');
    console.log('2 app-state MAC shadow: ok');
}

// 3: encrypted comment send with preflight.
{
    const secret = randomBytes(32);
    assert.equal(validateEncComment({
        parentKey: { id: 'P1', remoteJid: 'mock@g.us' },
        secret,
        text: ' halo ',
    }), 'halo');
    assert.throws(() => validateEncComment({ parentKey: {}, secret, text: 'x' }));
    const store = new Map();
    const crypto = {
        encryptAddon: (plaintext, key, iv, id, pair, useCase) => {
            const token = randomBytes(16);
            store.set(token.toString('hex'), { plaintext: Buffer.from(plaintext), pair, useCase });
            return token;
        },
        decryptAddon: (encPayload) => ({ plaintext: store.get(Buffer.from(encPayload).toString('hex')).plaintext }),
    };
    assert.equal(encCommentPreflight(crypto, {
        secret,
        parentId: 'P1',
        originalSender: '111@lid',
        addonSender: '222@lid',
    }), true);
    let sent = 0;
    const result = await sendEncCommentChecked(
        { user: { lid: '222:3@lid' } },
        'mock@g.us',
        { id: 'P1', remoteJid: 'mock@g.us', participant: '111@lid' },
        secret,
        'komentar',
        {},
        { crypto, send: async () => { sent += 1; return { key: { id: 'C1' } }; } },
    );
    assert.equal(result.preflightOk, true);
    assert.equal(sent, 1);
    console.log('3 enc comment send: ok');
}

// 4: alternative HKDF fallback media.
{
    assert.equal(hkdfInfoCandidates('image')[0], 'WhatsApp Image Keys');
    const selfTest = await hkdfFallbackSelfTest(fakeHkdf);
    assert.equal(selfTest.ok, true);
    assert.equal(selfTest.fallback, true);
    assert.equal(selfTest.infoUsed, 'WhatsApp Document Keys');
    await assert.rejects(decryptMediaWithHkdfFallback({
        mediaKey: randomBytes(32),
        encrypted: randomBytes(64),
        type: 'image',
        hkdf: fakeHkdf,
    }), /tidak ada domain HKDF/);
    console.log('4 media HKDF fallback: ok');
}

// 5: MEX phone-number fetch, SHARED/HIDDEN only.
{
    const shared = classifyMexPhoneTc({
        data: { fetch: { phone_number: '6281234567890', tc_token: Buffer.alloc(24).toString('base64') } },
    });
    assert.equal(shared.status, 'SHARED');
    assert.equal(shared.hasTcToken, true);
    assert.equal(shared.tcTokenLength, 24);
    assert.ok(!JSON.stringify(shared).includes('6281234567890'));
    const hidden = classifyMexPhoneTc({ data: { fetch: { phone_number: null, sharing: 'hidden' } } });
    assert.equal(hidden.status, 'HIDDEN');
    assert.equal(classifyMexPhoneTc({ data: {} }).status, 'UNKNOWN');
    await assert.rejects(fetchMexPhoneTcStatus({}, {}), /belum terbukti/);
    const suki = {
        generateMessageTag: () => 'mock-tag',
        query: async (node) => {
            assert.equal(node.attrs.xmlns, 'w:mex');
            assert.equal(node.content[0].attrs.query_id, 'mock-query-id');
            return {
                content: [{
                    tag: 'result',
                    content: Buffer.from(JSON.stringify({ data: { phone_number: '6281234567890' } })),
                }],
            };
        },
    };
    const fetched = await fetchMexPhoneTcStatus(suki, { queryId: 'mock-query-id', variables: {} });
    assert.equal(fetched.status, 'SHARED');
    assert.ok(!JSON.stringify(fetched).includes('6281234567890'));
    console.log('5 MEX phone TC: ok');
}

// 6: CRL bot MEX query status.
{
    const fresh = crlFreshness({
        crlName: 'whatsapp_simple_signal',
        serials: new Set(['aa', 'bb']),
        thisUpdateMs: 1000,
        nextUpdateMs: 9999999999999,
    }, 2000);
    assert.equal(fresh.verdict, 'fresh');
    assert.equal(fresh.revokedCount, 2);
    assert.equal(crlFreshness({ crlName: 'x', serials: new Set(), nextUpdateMs: 10 }, 2000).verdict, 'expired');
    assert.equal(crlFreshness({ crlName: 'x', error: 'argo' }).verdict, 'unreadable');
    const reports = await queryBotCrlStatus({}, async () => ({
        whatsapp_simple_signal: { crlName: 'whatsapp_simple_signal', serials: new Set(['aa']), nextUpdateMs: Date.now() + 60000 },
        whatsapp_feature: { crlName: 'whatsapp_feature', error: 'balasan MEX CRL bukan JSON (kemungkinan argo)' },
    }));
    assert.equal(reports.length, 2);
    assert.equal(reports[0].verdict, 'fresh');
    assert.equal(reports[1].verdict, 'unreadable');
    console.log('6 bot CRL query: ok');
}

// 7: retry pending-prekey/identity holder.
{
    assert.equal(retryPendingMock().ok, true);
    let clock = 0;
    const holder = createRetryPendingHolder({ ttlMs: 1000, cap: 2, now: () => clock });
    assert.equal(holder.observe(
        { direction: 'in', requester: '111@lid' },
        { hasPreKey: false },
    ).kind, 'pending-prekey');
    assert.equal(holder.observe({ direction: 'out' }, { hasPreKey: false }).wouldPark, false);
    holder.park({ chat: 'a@g.us', messageId: 'M1', requester: '111@lid', kind: 'pending-identity' });
    clock = 2000;
    assert.equal(holder.snapshot().length, 0);
    assert.throws(() => holder.park({ kind: 'nope' }));
    console.log('7 retry pending holder: ok');
}

// 8: offline device notification deferral observe.
{
    const observer = createOfflineDeviceObserver();
    const deviceNode = (offline) => ({
        tag: 'notification',
        attrs: { type: 'devices', from: '111@s.whatsapp.net', ...(offline ? { offline: '1' } : {}) },
        content: [{ tag: 'update', attrs: {}, content: [{ tag: 'device', attrs: {} }] }],
    });
    assert.equal(observer.feed(deviceNode(false)).wouldDefer, false);
    observer.feed({ tag: 'ib', content: [{ tag: 'offline_preview', attrs: {} }] });
    assert.equal(observer.feed(deviceNode(false)).wouldDefer, true);
    const end = observer.feed({ tag: 'ib', content: [{ tag: 'offline', attrs: { count: '3' } }] });
    assert.equal(end.wouldRelease, 1);
    assert.equal(observer.feed(deviceNode(true)).wouldDefer, true);
    const scanned = scanOfflineDeviceNotifications([{ node: deviceNode(true) }]);
    assert.equal(scanned.deviceNotifications, 1);
    assert.equal(scanned.wouldDefer, 1);
    console.log('8 offline device deferral: ok');
}

console.log('crypto candidates 1-8 mock tests: all ok');
