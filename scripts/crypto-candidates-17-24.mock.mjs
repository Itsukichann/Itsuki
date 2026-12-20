/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import assert from 'node:assert/strict';
import { classifyAddonRevoke } from '../src/lib/addon-revoke-classify.js';
import {
    botDeviceZeroCleanupDryRun,
    classifyBotDeviceZeroId,
} from '../src/lib/bot-device-zero-cleanup.js';
import { normalizeDisappearingInitiator } from '../src/lib/disappearing-initiator-normalize.js';
import {
    listDhashSnapshots,
    recordDhashSnapshot,
} from '../src/lib/identity-dhash-audit.js';
import {
    fetchMembershipFormKeyMetadata,
    membershipFormKeyMetadata,
} from '../src/lib/membership-form-key-mex.js';
import { validatePinAddon } from '../src/lib/pin-addon-validate.js';
import { auditPreKeyGeneration } from '../src/lib/prekey-generation-audit.js';
import {
    listSyncdOrphans,
    recordSyncdOrphan,
} from '../src/lib/syncd-orphan-replay-observe.js';

function memoryStore() {
    const settings = new Map();
    return {
        getSetting: (key) => settings.get(key),
        setSetting: (key, value) => settings.set(key, value),
    };
}

const keyB64 = Buffer.alloc(32, 7).toString('base64');
const meta = membershipFormKeyMetadata(JSON.stringify({
    data: { form_key: { key_id: 3, group_root_key: keyB64, pq_public_key: keyB64 } },
}));
assert.equal(meta.ok, true);
assert.equal(meta.pqFieldsIgnored, 1);
assert.equal(meta.keyEntries.find((entry) => entry.fingerprint).bytes, 32);
assert.ok(!JSON.stringify(meta).includes(keyB64));
assert.equal(membershipFormKeyMetadata('not json').reason, 'non-json');
assert.equal((await fetchMembershipFormKeyMetadata({}, {})).reason, 'query-id-required');

const store = memoryStore();
recordSyncdOrphan(store, { collection: 'regular', indexFingerprint: 'abc', keyId: 'k1' }, 1000);
recordSyncdOrphan(store, { collection: 'regular', indexFingerprint: 'abc', keyId: 'k1' }, 2000);
recordSyncdOrphan(store, { collection: 'regular', indexFingerprint: 'def', reason: 'mac-failed' }, 2000);
const orphans = listSyncdOrphans(store, { knownKeyIds: ['k1'], now: 3000 });
assert.equal(orphans.length, 2);
assert.equal(orphans.find((entry) => entry.indexFingerprint === 'abc').sightings, 2);
assert.equal(orphans.find((entry) => entry.indexFingerprint === 'abc').eligibility.eligible, true);
assert.equal(orphans.find((entry) => entry.indexFingerprint === 'def').eligibility.reason, 'mac-failed-not-replayable');

assert.equal(classifyAddonRevoke(
    { message: { protocolMessage: { type: 0, key: { id: 'A' } } } },
    { parent: { reactionMessage: { text: 'x' } }, queuedAddonKinds: ['reaction'] },
).action, 'drop-queued-orphans');
assert.equal(classifyAddonRevoke(
    { message: { reactionMessage: { text: '', key: { id: 'B' } } } },
).kind, 'reaction-removal');
assert.equal(classifyAddonRevoke({ message: { conversation: 'hi' } }).kind, 'none');

const now = 1700000000000;
assert.equal(validatePinAddon({ message: { pinInChatMessage: {
    type: 1, key: { id: 'P' }, senderTimestampMs: now, pinExpiryDuration: 86400,
} } }, { now }).valid, true);
assert.ok(validatePinAddon({ message: { pinInChatMessage: {
    type: 1, key: { id: 'P' }, senderTimestampMs: now, pinExpiryDuration: 60,
} } }, { now }).issues[0].startsWith('duration-not-allowed'));
assert.equal(validatePinAddon({ message: {} }, { now }).present, false);

assert.equal(normalizeDisappearingInitiator({ initiator: 2, initiatedByMe: true }, false).initiator, 'other');
assert.equal(normalizeDisappearingInitiator({ initiator: 'CHANGED_IN_CHAT' }, false).initiator, 'chat');
assert.equal(normalizeDisappearingInitiator({ initiator: 2, initiatedByMe: false }, false).consistent, false);

assert.equal(classifyBotDeviceZeroId('123.0@bot').deviceZero, true);
assert.equal(classifyBotDeviceZeroId('123.4@bot').deviceZero, false);
assert.equal(classifyBotDeviceZeroId('628123.0').bot, false);
const dry = await botDeviceZeroCleanupDryRun({
    async *listIds(type) {
        yield* type === 'session' ? ['1.0@bot', '6281.0'] : [];
    },
});
assert.equal(dry.deviceZeroTotal, 1);
assert.equal(dry.deleted, 0);

const audit = auditPreKeyGeneration(
    { nextPreKeyId: 900, firstUnuploadedPreKeyId: 850, signedPreKey: { keyId: 12 } },
    { serverCount: 700 },
);
assert.equal(audit.unuploadedBacklog, 50);
assert.equal(audit.healthy, true);
assert.ok(auditPreKeyGeneration(
    { nextPreKeyId: 10, firstUnuploadedPreKeyId: 20, signedPreKey: { keyId: 1 } },
).anomalies.includes('firstUnuploaded-ahead-of-next'));

const dstore = memoryStore();
assert.equal(recordDhashSnapshot(dstore, { category: 'last', dhash: 'a', userCount: 2 }, 1000).transition, 'first-seen');
assert.equal(recordDhashSnapshot(dstore, { category: 'last', dhash: 'b', userCount: 2 }, 2000).transition, 'dhash-only-invalidation');
assert.equal(recordDhashSnapshot(dstore, { category: 'last', dhash: 'b', userCount: 3 }, 3000).transition, 'users-changed-without-dhash');
assert.ok(!JSON.stringify(listDhashSnapshots(dstore)).includes('"a"'));

console.log('crypto candidates 17-24 mock: all assertions passed');
