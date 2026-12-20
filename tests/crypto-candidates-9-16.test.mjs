/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import test from 'node:test';

import { extractBoundedZip, summarizeLottie } from '../src/lib/bounded-zip.js';
import { classifyCoexV2Message } from '../src/lib/coexv2-bot-secret-observe.js';
import { classifySenderKeyMissingStanza, summarizeSenderKeyMissing } from '../src/lib/group-sender-key-missing.js';
import { classifyChangeLidStub, classifyLidMappingUpdate, scanLidMexStanzas } from '../src/lib/lid-change-observe.js';
import { listParkedPollVotes, observePollUpdates, optionHashHex, resolveParkedPollVotes } from '../src/lib/poll-parked-votes.js';
import { classifyShareOwnPn } from '../src/lib/share-own-pn-observe.js';
import {
    classifyDecodedActions,
    classifyMutationPairs,
    classifyPatchSequence,
    classifySyncdStructure,
} from '../src/lib/syncd-structural-observe.js';
import { classifyUsernameAccountSync } from '../src/lib/username-account-sync-observe.js';

function mockStore(poll) {
    const settings = new Map();
    return {
        getSetting: (key) => settings.get(key),
        setSetting: (key, value) => settings.set(key, value),
        getMessage: () => poll,
    };
}

test('9 parked vote resolves after add-option, old vote dropped', () => {
    const poll = { pollCreationMessageV3: { options: [{ optionName: 'A' }] } };
    const store = mockStore(poll);
    const payload = [{
        key: { remoteJid: '120@g.us', id: 'POLL1', fromMe: true },
        update: {
            pollUpdates: [{
                pollUpdateMessageKey: { remoteJid: '120@g.us', id: 'V1', participant: '628@s.whatsapp.net' },
                vote: { selectedOptions: [Buffer.from(optionHashHex('B'), 'hex')] },
                senderTimestampMs: 2000,
            }],
        },
    }];
    const parked = observePollUpdates(store, payload);
    assert.equal(parked.length, 1);
    assert.equal(parked[0].state, 'parked');
    assert.deepEqual(resolveParkedPollVotes(store, payload[0].key), []);
    poll.pollCreationMessageV3.options.push({ optionName: 'B' });
    const changed = resolveParkedPollVotes(store, payload[0].key, { addOptionAtMs: 1000 });
    assert.equal(changed[0].state, 'resolved');
    assert.deepEqual(changed[0].resolvedNames, ['B']);
    assert.equal(listParkedPollVotes(store)[0].state, 'resolved');

    const store2 = mockStore({ pollCreationMessageV3: { options: [{ optionName: 'A' }, { optionName: 'B' }] } });
    assert.deepEqual(observePollUpdates(store2, payload), []);
});

test('10 sender-key missing classification buckets', () => {
    const retry = {
        timestamp: 1,
        node: {
            tag: 'receipt',
            attrs: { type: 'retry', from: '120@g.us', participant: '628@s.whatsapp.net', id: 'M1', offline: '1' },
            content: [{ tag: 'retry', attrs: { error: '8', count: '1' } }],
        },
    };
    const skmsg = {
        timestamp: 2,
        node: {
            tag: 'message',
            attrs: { from: '120@g.us', participant: '628@s.whatsapp.net', id: 'M2' },
            content: [{ tag: 'enc', attrs: { type: 'skmsg' } }],
        },
    };
    const dm = { node: { tag: 'message', attrs: { from: '628@s.whatsapp.net' }, content: [{ tag: 'enc', attrs: { type: 'skmsg' } }] } };
    assert.equal(classifySenderKeyMissingStanza(retry).bucket, 'offline');
    assert.equal(classifySenderKeyMissingStanza(retry).errorName, 'MissingSenderKey');
    assert.equal(classifySenderKeyMissingStanza(dm), undefined);
    const summary = summarizeSenderKeyMissing([retry, skmsg]);
    assert.equal(summary.retries, 1);
    assert.equal(summary.groupSkmsg, 1);
    assert.deepEqual(summary.unobservableBuckets, ['install_pending', 'offline_backlog_pending']);
});

test('11 coexv2 existence metadata only, no secret bytes out', () => {
    const entry = classifyCoexV2Message({
        key: { remoteJid: '628@s.whatsapp.net', id: 'M1' },
        messageTimestamp: 1700000000,
        message: {
            conversation: 'halo',
            messageContextInfo: {
                messageSecret: Buffer.alloc(32, 7),
                botMetadata: { targetId: 'T1', expiry: 4102444800 },
            },
        },
    });
    assert.equal(entry.hasTargetId, true);
    assert.equal(entry.messageSecretBytes, 32);
    assert.equal(entry.recoveryApplicable, true);
    assert.equal(JSON.stringify(entry).includes(Buffer.alloc(32, 7).toString('base64')), false);
    assert.equal(classifyCoexV2Message({ message: { conversation: 'x' } }), undefined);
});

function buildZip(files) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const file of files) {
        const name = Buffer.from(file.name);
        const data = Buffer.from(file.data);
        const compressed = file.method === 8 ? deflateRawSync(data) : data;
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(file.method, 8);
        local.writeUInt32LE(compressed.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(name.length, 26);
        locals.push(local, name, compressed);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(file.method, 10);
        central.writeUInt32LE(compressed.length, 20);
        central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, name);
        offset += 30 + name.length + compressed.length;
    }
    const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(centralSize, 12);
    eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, ...centrals, eocd]);
}

test('12 bounded zip extracts lottie and rejects attacks', () => {
    const lottie = JSON.stringify({ v: '5.7', nm: 'x', w: 512, h: 512, fr: 30, ip: 0, op: 60, layers: [{}], assets: [] });
    const zip = buildZip([
        { name: 'animation.json', data: lottie, method: 8 },
        { name: 'images/a.png', data: 'png-bytes', method: 0 },
    ]);
    const { entries, totalBytes } = extractBoundedZip(zip);
    assert.equal(entries.length, 2);
    assert.equal(totalBytes, lottie.length + 9);
    const summary = summarizeLottie(entries);
    assert.equal(summary.durationSeconds, 2);
    assert.equal(summary.layers, 1);
    assert.throws(() => extractBoundedZip(buildZip([{ name: '../evil.json', data: '{}', method: 0 }])), /tidak aman/);
    assert.throws(() => extractBoundedZip(buildZip([{ name: 'a.json', data: 'x'.repeat(200000), method: 8 }])), /rasio/);
    assert.throws(() => extractBoundedZip(Buffer.from('not a zip at all........')), /bukan ZIP/);
    assert.throws(() => extractBoundedZip(zip, { maxEntries: 1 }), /melebihi batas/);
});

test('13 shareOwnPn classification', () => {
    const report = classifyShareOwnPn([
        { index: ['shareOwnPn', '12345@lid'], source: 'snapshot', syncAction: { value: { timestamp: 1700000000 } } },
        { index: ['shareOwnPn', 'bukan-jid'], source: 'snapshot', syncAction: { value: {} } },
        { index: ['shareOwnPn', '999@lid'], operation: 1, syncAction: { value: {} } },
        { index: ['mute', '628@s.whatsapp.net'], syncAction: { value: {} } },
    ]);
    assert.equal(report.total, 3);
    assert.deepEqual(report.grants, ['12345@lid']);
    assert.equal(report.malformed, 1);
    assert.equal(report.unsupportedOperation, 1);
});

test('14 username account-sync existence only', () => {
    const report = classifyUsernameAccountSync([
        { index: ['username_chat_start_mode'], collection: 'regular', syncAction: { value: { usernameChatStartMode: { chatStartMode: 1 }, timestamp: 1 } } },
        { index: ['contact', 'x'], collection: 'regular', syncAction: { value: { pinAction: { pin: '1234' }, isUsernameDeleted: true } } },
        { index: ['mute', 'x'], syncAction: { value: { timestamp: 1 } } },
    ]);
    assert.equal(report.usernameIndexMutations, 1);
    assert.equal(report.signals.chatStartMode, 1);
    assert.equal(report.signals.pin, 1);
    assert.equal(report.signals.revoked, 1);
    assert.equal(JSON.stringify(report).includes('1234'), false);
});

test('15 lid change classification and stanza scan', () => {
    assert.equal(classifyLidMappingUpdate({ pn: '628@s.whatsapp.net', lid: '1@lid' }, null).verdict, 'new');
    assert.equal(classifyLidMappingUpdate({ pn: '628@s.whatsapp.net', lid: '2@lid' }, '1@lid').verdict, 'changed');
    assert.equal(classifyLidMappingUpdate({ pn: '628@s.whatsapp.net', lid: '1@lid' }, '1@lid').verdict, 'same');
    assert.equal(classifyChangeLidStub({ messageStubType: 213, key: { remoteJid: '628@s.whatsapp.net' } }).kind, 'change-lid-stub');
    const matches = scanLidMexStanzas([
        { timestamp: 1, node: { tag: 'iq', attrs: { type: 'result', xmlns: 'w:mex' }, content: [{ tag: 'result', attrs: { lid: '1@lid' } }] } },
        { timestamp: 2, node: { tag: 'message', attrs: { from: 'x' }, content: [] } },
    ]);
    assert.equal(matches.length, 1);
    assert.ok(matches[0].mentions.some((mention) => mention.includes('lid')));
});

test('16 syncd structural classification', () => {
    const record = (fill, keyFill = 1) => ({
        index: { blob: Buffer.alloc(32, fill) },
        value: { blob: Buffer.alloc(64, fill) },
        keyId: { id: Buffer.alloc(16, keyFill) },
    });
    const pairs = classifyMutationPairs([
        { operation: 0, record: record(1) },
        { operation: 1, record: record(1) },
        { operation: 0, record: record(2) },
        { operation: 0, record: record(2) },
    ]);
    assert.equal(pairs.crossOperation.length, 1);
    assert.equal(pairs.sameOperation.length, 1);
    assert.equal(pairs.crossOperation[0].sameKeyId, true);

    const sequence = classifyPatchSequence(10, [
        { version: { version: 11 } },
        { version: { version: 13 } },
        { version: { version: 13 } },
    ]);
    assert.equal(sequence.monotonic, false);
    assert.equal(sequence.issues.length, 2);

    const decoded = classifyDecodedActions([
        { index: ['mute', 'x'], syncAction: { value: { timestamp: 1700000000 } } },
        { index: ['username_future', 'x'], syncAction: { value: { timestamp: 0 } } },
        { index: ['star', 'x'], syncAction: {} },
    ], 1700000100);
    assert.equal(decoded.unknownActions.username_future, 1);
    assert.equal(decoded.zeroTimestamp, 1);
    assert.equal(decoded.missingValue, 1);

    const structure = classifySyncdStructure({
        collection: 'regular',
        snapshot: { version: { version: 10 }, records: [record(3)] },
        patches: [{ version: { version: 11 }, mutations: [{ operation: 0, record: record(4) }] }],
        mutations: [{ index: ['shareOwnPn', '1@lid'], syncAction: { value: { timestamp: 1700000000 } } }],
        patchErrors: [],
    });
    assert.equal(structure.patchSequence.monotonic, true);
    assert.equal(structure.decoded.knownActions.shareOwnPn, 1);
});
