/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { srtpMockSelfTest } from '../src/lib/galaxy-flow-crypto.js';

test('srtp mock protects and unprotects only its own synthetic packets', () => {
    for (let run = 0; run < 20; run++) {
        const mock = srtpMockSelfTest();
        assert.equal(mock.headerBytes, 12);
        assert.equal(mock.authTagBytes, 10);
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
    }
});
