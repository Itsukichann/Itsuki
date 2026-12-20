/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
    planStatusScopeSend,
    statusScopeMockSelfTest,
    statusScopeScopedEncryptMockSelfTest,
} from '../src/lib/status-session-scope.js';
import {
    applyStatusScopeLibsignalPatch,
    applyStatusScopeMessagesSendPatch,
    applyStatusScopeSendPatchFiles,
    applyStatusScopeSignalUtilPatch,
} from '../scripts/patch-fragments/status-session-scope-send.js';

const LIBSIGNAL_FIXTURE = `
    const repository = {
        supportsStatusSessions: true,
        async encryptMessage({ jid, data }) {
            const { type, ciphertext } = await encrypt(store, await wireAddress(jid), data, options);
            return { type, ciphertext };
        },
        async injectE2ESession({ jid, session }) {
            await processPreKeyBundle(store, await wireAddress(jid), {}, options);
        },
    };
`;

const SIGNAL_UTIL_FIXTURE = `
export const parseAndInjectE2ESessions = async (node, repository) => {
    await repository.injectE2ESession({
        jid,
        session: {},
    });
};
`;

const MESSAGES_SEND_FIXTURE = `
    const assertSessions = async (jids, force) => {
        const sessionValidation = await signalRepository.validateSession(jid);
        await parseAndInjectE2ESessions(result, signalRepository);
    };
    const assertSessionsForSend = async (jids) => {
        await assertSessions(jids);
    };
    const createParticipantNodes = async (recipientJids, message, extraAttrs, dsmMessage, optional = false) => {
        const { type, ciphertext } = await signalRepository.encryptMessage({ jid, data: bytes });
    };
    const relay = async () => {
                        const sessionError = await assertSessionsForSend(senderKeyRecipients);
                        const result = await createParticipantNodes(senderKeyRecipients, senderKeyMsg, extraAttrs).catch(() => ({ nodes: [] }));
                        participants.push(...result.nodes);
                        senderKeyMemoryUpdate = result.nodes.length
                            ? {}
                            : undefined;
    };
`;

test('mock self-test passes every stanza and scoped-encrypt check', () => {
    const verdicts = statusScopeMockSelfTest();
    for (const [name, ok] of Object.entries(verdicts)) {
        assert.equal(ok, true, name);
    }
});

test('scoped encrypt mock roundtrips only in the status store', () => {
    const verdicts = statusScopeScopedEncryptMockSelfTest();
    assert.equal(verdicts.scopedRoundtripOk, true);
    assert.equal(verdicts.defaultStoreUntouched, true);
    assert.equal(verdicts.defaultDecryptRejected, true);
});

test('send plan scopes only sender mode with both capabilities', () => {
    const repository = {
        supportsStatusSessions: true,
        supportsStatusSessionEncrypt: true,
        supportsStatusSessionInject: true,
    };
    assert.deepEqual(
        planStatusScopeSend({ mode: 2, repository, distributions: 2 }),
        { scope: 'status', meta: true, fallback: false, reasons: [] },
    );
    assert.equal(planStatusScopeSend({ mode: 0, repository, distributions: 2 }).fallback, true);
    assert.equal(planStatusScopeSend({ mode: 1, repository, distributions: 2 }).meta, false);
    assert.equal(planStatusScopeSend({ mode: 3, repository, distributions: 0 }).meta, false);
    assert.equal(
        planStatusScopeSend({ mode: 2, repository: {}, distributions: 2 }).scope,
        undefined,
    );
});

test('libsignal fragment scopes encrypt and inject, idempotently', () => {
    const once = applyStatusScopeLibsignalPatch(LIBSIGNAL_FIXTURE);
    assert.deepEqual(once.failures, []);
    assert.equal(once.changed, true);
    assert.match(once.source, /supportsStatusSessionEncrypt: true/);
    assert.match(once.source, /encrypt\(sessionScope === 'status' \? statusStore : store/);
    assert.match(once.source, /processPreKeyBundle\(sessionScope === 'status' \? statusStore : store,/);
    const twice = applyStatusScopeLibsignalPatch(once.source);
    assert.deepEqual(twice.failures, []);
    assert.equal(twice.changed, false);
    assert.equal(twice.source, once.source);
});

test('signal util fragment forwards the scope to injection', () => {
    const result = applyStatusScopeSignalUtilPatch(SIGNAL_UTIL_FIXTURE);
    assert.deepEqual(result.failures, []);
    assert.match(result.source, /parseAndInjectE2ESessions = async \(node, repository, sessionScope\)/);
    assert.match(result.source, /injectE2ESession\(\{\s+sessionScope,/);
});

test('messages-send fragment gates scope on mode and merges the meta', () => {
    const result = applyStatusScopeMessagesSendPatch(MESSAGES_SEND_FIXTURE);
    assert.deepEqual(result.failures, []);
    assert.match(result.source, /config\.getStatusSessionMode\?\.\(\) \?\? 1\) >= 2/);
    assert.match(result.source, /assertSessionsForSend\(senderKeyRecipients, statusSessionScope\)/);
    assert.match(result.source, /extraAttrs, undefined, false, statusSessionScope\)/);
    assert.match(result.source, /existingMeta\.attrs\.session_scope = 'status'/);
    assert.match(result.source, /validateSession\(jid, sessionScope\)/);
    const twice = applyStatusScopeMessagesSendPatch(result.source);
    assert.deepEqual(twice.failures, []);
    assert.equal(twice.changed, false);
});

test('fragment fails closed and writes nothing when an anchor is missing', () => {
    const broken = applyStatusScopeMessagesSendPatch('const unrelated = true;');
    assert.equal(broken.changed, false);
    assert.equal(broken.source, 'const unrelated = true;');
    assert.ok(broken.failures.length > 0);

    const root = mkdtempSync(join(tmpdir(), 'status-scope-'));
    for (const dir of ['Signal', 'Utils', 'Socket']) {
        mkdirSync(join(root, dir));
    }
    writeFileSync(join(root, 'Signal', 'libsignal.js'), LIBSIGNAL_FIXTURE);
    writeFileSync(join(root, 'Utils', 'signal.js'), SIGNAL_UTIL_FIXTURE);
    writeFileSync(join(root, 'Socket', 'messages-send.js'), 'const unrelated = true;');
    const failures = applyStatusScopeSendPatchFiles(root);
    assert.ok(failures.length > 0);
    assert.equal(readFileSync(join(root, 'Signal', 'libsignal.js'), 'utf8'), LIBSIGNAL_FIXTURE);
    assert.equal(readFileSync(join(root, 'Utils', 'signal.js'), 'utf8'), SIGNAL_UTIL_FIXTURE);
});

test('fragment applies to all three files together when anchors match', () => {
    const root = mkdtempSync(join(tmpdir(), 'status-scope-'));
    for (const dir of ['Signal', 'Utils', 'Socket']) {
        mkdirSync(join(root, dir));
    }
    writeFileSync(join(root, 'Signal', 'libsignal.js'), LIBSIGNAL_FIXTURE);
    writeFileSync(join(root, 'Utils', 'signal.js'), SIGNAL_UTIL_FIXTURE);
    writeFileSync(join(root, 'Socket', 'messages-send.js'), MESSAGES_SEND_FIXTURE);
    assert.deepEqual(applyStatusScopeSendPatchFiles(root), []);
    assert.match(
        readFileSync(join(root, 'Socket', 'messages-send.js'), 'utf8'),
        /statusSessionScope/,
    );
    assert.deepEqual(applyStatusScopeSendPatchFiles(root), []);
});
