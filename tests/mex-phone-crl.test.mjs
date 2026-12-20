/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
    CRL_NAMES,
    CRL_QUERY_ID,
    fetchBotCrl,
    fetchBotCrls,
} from '../src/lib/bot-signature.js';
import {
    MEX_PHONE_QUERY_ID,
    classifyMexPhoneTc,
    fetchMexPhoneTcStatus,
    mexErrorSummary,
} from '../src/lib/mex-phone-tc.js';

const LID = '123456789012345@lid';

function mockSuki(replyContent, seen) {
    return {
        generateMessageTag: () => 'TAG1',
        query: async (node) => {
            seen.push(node);
            return { content: [{ tag: 'result', content: replyContent }] };
        },
    };
}

function jsonReply(value) {
    return Buffer.from(JSON.stringify(value));
}

test('phone fetch uses proven query id and exact WA Web variables, never returns the number', async () => {
    const seen = [];
    const suki = mockSuki(jsonReply({
        data: {
            xwa2_phone_number_fetch: {
                lid: LID,
                pn_jid: '6281234567890@s.whatsapp.net',
                status: 'SHARED',
            },
        },
    }), seen);
    const result = await fetchMexPhoneTcStatus(suki, {
        lid: LID,
        tcToken: Buffer.from([1, 2, 3]),
        commonGroupId: '120363000000000000@g.us',
    });
    assert.equal(result.status, 'SHARED');
    assert.equal(result.tcTokenSent, true);
    assert.equal(result.tcTokenLength, 3);
    assert.ok(!JSON.stringify(result).includes('6281234567890'));
    const query = seen[0].content[0];
    assert.equal(seen[0].attrs.xmlns, 'w:mex');
    assert.equal(query.attrs.query_id, '29081097114889027');
    assert.equal(MEX_PHONE_QUERY_ID, '29081097114889027');
    assert.deepEqual(JSON.parse(query.content.toString('utf8')), {
        variables: {
            input: {
                lid: LID,
                tc_token: Buffer.from([1, 2, 3]).toString('base64'),
                common_group_id: '120363000000000000@g.us',
            },
        },
    });
});

test('phone fetch without token or group omits both hints', async () => {
    const seen = [];
    const suki = mockSuki(jsonReply({
        data: { xwa2_phone_number_fetch: { lid: LID, pn_jid: null, status: 'HIDDEN' } },
    }), seen);
    const result = await fetchMexPhoneTcStatus(suki, {
        lid: LID,
        readToken: async () => undefined,
    });
    assert.equal(result.status, 'HIDDEN');
    assert.equal(result.tcTokenSent, false);
    assert.deepEqual(JSON.parse(seen[0].content[0].content.toString('utf8')), {
        variables: { input: { lid: LID } },
    });
});

test('classifier mirrors WA Web validation: lid mismatch, SHARED without valid PN, unknown status', () => {
    const wrap = (field) => ({ data: { xwa2_phone_number_fetch: field } });
    assert.equal(classifyMexPhoneTc(wrap({ lid: '999@lid', status: 'HIDDEN' }), LID).status, 'UNKNOWN');
    assert.equal(classifyMexPhoneTc(wrap({ lid: LID, status: 'SHARED', pn_jid: null }), LID).status, 'UNKNOWN');
    assert.equal(classifyMexPhoneTc(wrap({ lid: LID, status: 'SHARED', pn_jid: '123@lid' }), LID).status, 'UNKNOWN');
    assert.equal(classifyMexPhoneTc(wrap({ lid: LID, status: 'MAYBE' }), LID).status, 'UNKNOWN');
    assert.equal(classifyMexPhoneTc(wrap(null), LID).status, 'UNKNOWN');
});

test('MEX errors summary picks is_summary then error_code entry', () => {
    assert.equal(mexErrorSummary([
        { message: 'first', extensions: { error_code: 400 } },
        { message: 'summary', extensions: { is_summary: true, error_code: 403 } },
    ]), 'summary (error_code 403)');
    assert.equal(mexErrorSummary([{ message: 'plain' }]), 'plain');
    assert.equal(mexErrorSummary([]), undefined);
    const classified = classifyMexPhoneTc({
        errors: [{ message: 'not allowed', extensions: { error_code: 403 } }],
    }, LID);
    assert.equal(classified.status, 'UNKNOWN');
    assert.match(classified.error, /not allowed \(error_code 403\)/);
});

test('non-JSON phone reply reports metadata only', async () => {
    const seen = [];
    const suki = mockSuki(Buffer.from([0x00, 0x01, 0x02, 0xff]), seen);
    const result = await fetchMexPhoneTcStatus(suki, {
        lid: LID,
        readToken: async () => undefined,
    });
    assert.equal(result.status, 'UNKNOWN');
    assert.equal(result.replyBytes, 4);
    assert.equal(result.replyHeadHex, '000102ff');
});

test('phone fetch rejects a non-LID target before querying', async () => {
    const seen = [];
    await assert.rejects(
        fetchMexPhoneTcStatus(mockSuki(jsonReply({}), seen), { lid: '628123@s.whatsapp.net' }),
        /LID JID/,
    );
    assert.equal(seen.length, 0);
});

function der(tag, content) {
    return Buffer.concat([Buffer.from([tag, content.length]), content]);
}

function mockCrlDer() {
    const entry = der(0x30, Buffer.concat([
        der(0x02, Buffer.from([0x00, 0xab, 0xcd])),
        der(0x17, Buffer.from('260101000000Z')),
    ]));
    const tbs = der(0x30, Buffer.concat([
        der(0x17, Buffer.from('260101000000Z')),
        der(0x17, Buffer.from('270101000000Z')),
        der(0x30, entry),
    ]));
    return der(0x30, tbs);
}

test('fetchBotCrls queries exactly one CRL', async () => {
    const seen = [];
    const suki = mockSuki(Buffer.from([0xde, 0xad]), seen);
    const byName = await fetchBotCrls(suki);
    assert.deepEqual(Object.keys(byName), ['whatsapp_simple_signal']);
    assert.equal(seen.length, 1);
    assert.equal(byName.whatsapp_simple_signal.serials, undefined);
    assert.equal(byName.whatsapp_simple_signal.replyBytes, 2);
    assert.equal(byName.whatsapp_simple_signal.replyHeadHex, 'dead');
    assert.match(byName.whatsapp_simple_signal.error, /bukan JSON \(2 byte, awal dead/);
});

test('CRL fetch uses proven query id, single WA Web CRL name, parses JSON reply', async () => {
    assert.deepEqual(CRL_NAMES, ['whatsapp_simple_signal']);
    assert.equal(CRL_QUERY_ID, '35807917542188393');
    const seen = [];
    const suki = mockSuki(jsonReply({
        data: {
            xwa2_fetch_feature_pki_crl: {
                crl: mockCrlDer().toString('base64'),
                next_update: '1798761600',
            },
        },
    }), seen);
    const state = await fetchBotCrl(suki);
    assert.deepEqual([...state.serials], ['abcd']);
    assert.equal(state.nextUpdateMs, 1798761600000);
    const query = seen[0].content[0];
    assert.equal(query.attrs.query_id, '35807917542188393');
    assert.deepEqual(JSON.parse(query.content.toString('utf8')), {
        variables: { crl_name: 'whatsapp_simple_signal' },
    });
});

test('CRL JSON errors reply surfaces error_code summary', async () => {
    const seen = [];
    const suki = mockSuki(jsonReply({
        errors: [{ message: 'crl unavailable', extensions: { error_code: 503 } }],
    }), seen);
    const state = await fetchBotCrl(suki, 'whatsapp_simple_signal_errors_probe');
    assert.equal(state.serials, undefined);
    assert.equal(state.error, 'crl unavailable (error_code 503)');
});
