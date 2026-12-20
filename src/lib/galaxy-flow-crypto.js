/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createCipheriv, createDecipheriv, createHmac, generateKeyPairSync, hkdfSync, privateDecrypt, publicEncrypt, randomBytes, timingSafeEqual, constants } from 'node:crypto';

/**
 * Galaxy Flows response encryption shape: a random AES-128-GCM key
 * wrapped with the flow public key via RSA-OAEP SHA-256, payload
 * encrypted with that key and a random IV. Baileys 7.2.4 has no
 * Galaxy flow crypto. This is a local self-test only; no flow is
 * opened and nothing is sent.
 *
 * @returns {object} Roundtrip metadata, no key material.
 */
export function galaxyFlowSelfTest() {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const aesKey = randomBytes(16);
    const iv = randomBytes(12);
    const plaintext = Buffer.from(JSON.stringify({ screen: 'self-test', ok: true }), 'utf-8');
    const cipher = createCipheriv('aes-128-gcm', aesKey, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    const wrappedKey = publicEncrypt({
        key: publicKey,
        padding: constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha256',
    }, aesKey);
    const unwrapped = privateDecrypt({
        key: privateKey,
        padding: constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha256',
    }, wrappedKey);
    const decipher = createDecipheriv('aes-128-gcm', unwrapped, iv);
    decipher.setAuthTag(tag);
    const recovered = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    let tamperRejected = false;
    try {
        const bad = createDecipheriv('aes-128-gcm', unwrapped, iv);
        bad.setAuthTag(tag);
        const flipped = Buffer.from(ciphertext);
        flipped[0] ^= 1;
        Buffer.concat([bad.update(flipped), bad.final()]);
    } catch {
        tamperRejected = true;
    }
    return {
        wrappedKeyBytes: wrappedKey.length,
        ivBytes: iv.length,
        ciphertextBytes: ciphertext.length,
        tagBytes: tag.length,
        roundtripOk: recovered.equals(plaintext),
        tamperRejected,
    };
}

/**
 * Count VoIP enc lifecycle nodes in stored raw stanzas, metadata
 * only. Never decrypts and never touches the call ratchet.
 *
 * @param {object[]} stanzas - Rows from store.getRawStanzas.
 * @returns {object} Counts per node tag.
 */
export function countVoipEncNodes(stanzas) {
    const counts = { call: 0, enc: 0, encRekey: 0, offer: 0, accept: 0, reject: 0, terminate: 0 };
    const walk = (node) => {
        if (!node || typeof node !== 'object') {
            return;
        }
        const tag = node.tag;
        if (tag === 'call') counts.call += 1;
        if (tag === 'enc') counts.enc += 1;
        if (tag === 'enc_rekey') counts.encRekey += 1;
        if (tag === 'offer') counts.offer += 1;
        if (tag === 'accept') counts.accept += 1;
        if (tag === 'reject') counts.reject += 1;
        if (tag === 'terminate') counts.terminate += 1;
        for (const child of Array.isArray(node.content) ? node.content : []) {
            walk(child);
        }
    };
    for (const stanza of stanzas ?? []) {
        walk(stanza?.node ?? stanza);
    }
    return counts;
}

function contentLength(content) {
    if (Buffer.isBuffer(content) || content instanceof Uint8Array) {
        return content.byteLength;
    }
    if (typeof content === 'string') {
        return Buffer.byteLength(content);
    }
    if (content && typeof content === 'object' && typeof content.$bytes === 'string') {
        return Number(content.truncated) || Buffer.from(content.$bytes, 'base64').length;
    }
    if (Array.isArray(content)) {
        return content.reduce((sum, child) => sum + contentLength(child?.content), 0);
    }
    return 0;
}

const CONTEXT_TAGS = ['offer', 'accept', 'receipt', 'call'];

function enumAttrValue(value) {
    const text = String(value ?? '');
    return /^[a-z0-9_-]{1,32}$/.test(text) ? text : 'other';
}

/**
 * VoIP enc observation over stored raw stanzas, metadata
 * only: direction, parent context, attr names with distinct
 * value counts, ciphertext length distribution, distinct
 * call-id count, and time window. WAWebVoipValidateAndDecryptEnc
 * reads enc type, count, and session_type plus a sibling
 * device-identity node, so those enum/count facts are
 * tallied here too. Other attr and call-id values are
 * never returned; nothing is decrypted and the call
 * ratchet is never touched.
 *
 * @param {object[]} stanzas - Rows from store.getRawStanzas.
 * @returns {object} Observation summary.
 */
export function analyzeVoipEncStanzas(stanzas) {
    const summary = {
        total: 0,
        byDirection: { in: 0, out: 0 },
        byContext: {},
        byTag: {},
        attrNames: {},
        ciphertextLengths: {},
        encTypes: {},
        sessionTypes: {},
        deviceIdentityPresent: 0,
        retryCountMax: 0,
        distinctCallIds: 0,
        windowStart: undefined,
        windowEnd: undefined,
    };
    const callIds = new Set();
    const attrValues = {};
    const walk = (node, direction, ancestors, siblingTags = []) => {
        if (!node || typeof node !== 'object') {
            return;
        }
        if (node.attrs?.['call-id']) {
            callIds.add(node.attrs['call-id']);
        }
        if (node.tag === 'enc' || node.tag === 'enc_rekey') {
            const context = [...ancestors].reverse().find((tag) => CONTEXT_TAGS.includes(tag)) ?? 'other';
            summary.total += 1;
            summary.byDirection[direction] += 1;
            summary.byContext[context] = (summary.byContext[context] ?? 0) + 1;
            summary.byTag[node.tag] = (summary.byTag[node.tag] ?? 0) + 1;
            for (const [name, value] of Object.entries(node.attrs ?? {})) {
                attrValues[name] ??= new Set();
                attrValues[name].add(String(value));
            }
            const encType = enumAttrValue(node.attrs?.type);
            summary.encTypes[encType] = (summary.encTypes[encType] ?? 0) + 1;
            if (node.attrs?.session_type != null) {
                const sessionType = enumAttrValue(node.attrs.session_type);
                summary.sessionTypes[sessionType] = (summary.sessionTypes[sessionType] ?? 0) + 1;
            }
            if (siblingTags.includes('device-identity')) {
                summary.deviceIdentityPresent += 1;
            }
            const retryCount = Number(node.attrs?.count);
            if (Number.isInteger(retryCount) && retryCount > summary.retryCountMax) {
                summary.retryCountMax = retryCount;
            }
            const length = contentLength(node.content);
            summary.ciphertextLengths[length] = (summary.ciphertextLengths[length] ?? 0) + 1;
        }
        const childTags = (Array.isArray(node.content) ? node.content : [])
            .map((child) => child?.tag)
            .filter(Boolean);
        for (const child of Array.isArray(node.content) ? node.content : []) {
            walk(child, direction, [...ancestors, node.tag], childTags);
        }
    };
    for (const stanza of stanzas ?? []) {
        const node = stanza?.node ?? stanza;
        const direction = node?.attrs?._direction === 'out' || stanza?.attrs?._direction === 'out'
            ? 'out'
            : 'in';
        if (Number.isFinite(stanza?.timestamp)) {
            summary.windowStart = Math.min(summary.windowStart ?? stanza.timestamp, stanza.timestamp);
            summary.windowEnd = Math.max(summary.windowEnd ?? stanza.timestamp, stanza.timestamp);
        }
        walk(node, direction, []);
    }
    summary.distinctCallIds = callIds.size;
    for (const [name, values] of Object.entries(attrValues)) {
        summary.attrNames[name] = values.size;
    }
    return summary;
}

const SRTP_HEADER_BYTES = 12;
const SRTP_AUTH_TAG_BYTES = 10;
const SRTP_REPLAY_WINDOW = 64;

function deriveSrtpMockSessionKeys(masterKey, masterSalt) {
    const derive = (label, bytes) => Buffer.from(
        hkdfSync('sha256', masterKey, masterSalt, `itsuki-srtp-mock-${label}`, bytes),
    );
    return {
        cipherKey: derive('cipher', 16),
        authKey: derive('auth', 20),
        sessionSalt: derive('salt', 14),
    };
}

function srtpMockIv(sessionSalt, ssrc, index) {
    const iv = Buffer.alloc(16);
    sessionSalt.copy(iv, 0);
    iv.writeUInt32BE((iv.readUInt32BE(4) ^ ssrc) >>> 0, 4);
    const indexBytes = Buffer.alloc(6);
    indexBytes.writeUIntBE(index, 0, 6);
    for (let offset = 0; offset < indexBytes.length; offset++) {
        iv[8 + offset] ^= indexBytes[offset];
    }
    return iv;
}

function srtpMockAuthTag(authKey, header, ciphertext, roc) {
    const rocBytes = Buffer.alloc(4);
    rocBytes.writeUInt32BE(roc >>> 0, 0);
    return createHmac('sha1', authKey)
        .update(header)
        .update(ciphertext)
        .update(rocBytes)
        .digest()
        .subarray(0, SRTP_AUTH_TAG_BYTES);
}

function createSrtpMockSender(keys, ssrc, initialSequence) {
    let sequence = initialSequence;
    let roc = 0;
    return {
        protect(plaintext, timestamp) {
            const header = Buffer.alloc(SRTP_HEADER_BYTES);
            header[0] = 0x80;
            header[1] = 111;
            header.writeUInt16BE(sequence, 2);
            header.writeUInt32BE(timestamp >>> 0, 4);
            header.writeUInt32BE(ssrc >>> 0, 8);
            const index = roc * 65536 + sequence;
            const cipher = createCipheriv(
                'aes-128-ctr',
                keys.cipherKey,
                srtpMockIv(keys.sessionSalt, ssrc, index),
            );
            const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
            const tag = srtpMockAuthTag(keys.authKey, header, ciphertext, roc);
            sequence += 1;
            if (sequence > 0xffff) {
                sequence = 0;
                roc += 1;
            }
            return Buffer.concat([header, ciphertext, tag]);
        },
    };
}

function createSrtpMockReceiver(keys, ssrc) {
    let highestIndex = null;
    let replayWindow = 0n;
    const estimateIndex = (sequence) => {
        if (highestIndex === null) {
            return sequence;
        }
        const highestRoc = Math.floor(highestIndex / 65536);
        const highestSequence = highestIndex % 65536;
        let roc = highestRoc;
        if (highestSequence < 32768 && sequence - highestSequence > 32768) {
            roc -= 1;
        } else if (highestSequence >= 32768 && highestSequence - sequence > 32768) {
            roc += 1;
        }
        return roc < 0 ? null : roc * 65536 + sequence;
    };
    return {
        unprotect(packet) {
            if (!Buffer.isBuffer(packet) || packet.length < SRTP_HEADER_BYTES + SRTP_AUTH_TAG_BYTES) {
                return null;
            }
            const header = packet.subarray(0, SRTP_HEADER_BYTES);
            if ((header[0] >> 6) !== 2 || header.readUInt32BE(8) !== (ssrc >>> 0)) {
                return null;
            }
            const sequence = header.readUInt16BE(2);
            const index = estimateIndex(sequence);
            if (index === null) {
                return null;
            }
            const ciphertext = packet.subarray(
                SRTP_HEADER_BYTES,
                packet.length - SRTP_AUTH_TAG_BYTES,
            );
            const tag = packet.subarray(packet.length - SRTP_AUTH_TAG_BYTES);
            const expected = srtpMockAuthTag(
                keys.authKey,
                header,
                ciphertext,
                Math.floor(index / 65536),
            );
            if (!timingSafeEqual(expected, tag)) {
                return null;
            }
            if (highestIndex !== null && index <= highestIndex - SRTP_REPLAY_WINDOW) {
                return null;
            }
            if (highestIndex !== null && index <= highestIndex) {
                const offset = BigInt(highestIndex - index);
                if ((replayWindow & (1n << offset)) !== 0n) {
                    return null;
                }
            }
            const decipher = createDecipheriv(
                'aes-128-ctr',
                keys.cipherKey,
                srtpMockIv(keys.sessionSalt, ssrc, index),
            );
            const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
            if (highestIndex === null || index > highestIndex) {
                const shift = highestIndex === null ? SRTP_REPLAY_WINDOW : index - highestIndex;
                replayWindow = shift >= SRTP_REPLAY_WINDOW
                    ? 1n
                    : ((replayWindow << BigInt(shift)) | 1n)
                        & ((1n << BigInt(SRTP_REPLAY_WINDOW)) - 1n);
                highestIndex = index;
            } else {
                replayWindow |= 1n << BigInt(highestIndex - index);
            }
            return plaintext;
        },
    };
}

/**
 * Local SRTP-shaped mock only, with throwaway keys and
 * synthetic packets this process protects itself: session
 * keys are domain-separated from a mock master key/salt,
 * the AES-CM IV is built from session salt, SSRC, and the
 * ROC||sequence packet index, and the HMAC-SHA1 tag covers
 * header, ciphertext, and ROC. Authentication is verified
 * before the replay window is marked, so a tampered packet
 * cannot poison it. No UDP, call, ratchet, or foreign
 * packet is touched, and no wire compatibility is claimed.
 *
 * @returns {object} Mock protect/unprotect verdicts, no key material.
 */
export function srtpMockSelfTest() {
    const keys = deriveSrtpMockSessionKeys(randomBytes(16), randomBytes(14));
    const ssrc = randomBytes(4).readUInt32BE(0);
    const plaintext = Buffer.from('itsuki-srtp-mock-payload', 'utf8');
    const sender = createSrtpMockSender(keys, ssrc, 0xfffe);
    const receiver = createSrtpMockReceiver(keys, ssrc);
    const packets = [0, 1, 2, 3].map((step) => sender.protect(plaintext, step * 960));
    const recovered = packets.map((packet) => receiver.unprotect(packet));
    const roundtripOk = recovered.every((value) => value?.equals(plaintext));
    const replayRejected = receiver.unprotect(packets[3]) === null;
    const ciphertextOf = (packet) => packet.subarray(
        SRTP_HEADER_BYTES,
        packet.length - SRTP_AUTH_TAG_BYTES,
    );
    const ivUniquePerPacket = !ciphertextOf(packets[0]).equals(ciphertextOf(packets[1]));

    const tamperSender = createSrtpMockSender(keys, ssrc, 10);
    const tamperReceiver = createSrtpMockReceiver(keys, ssrc);
    const genuine = tamperSender.protect(plaintext, 9600);
    const payloadTampered = Buffer.from(genuine);
    payloadTampered[SRTP_HEADER_BYTES] ^= 1;
    const headerTampered = Buffer.from(genuine);
    headerTampered[7] ^= 1;
    const tamperRejected = tamperReceiver.unprotect(payloadTampered) === null;
    const headerTamperRejected = tamperReceiver.unprotect(headerTampered) === null;
    const tamperDoesNotPoisonReplay = tamperReceiver.unprotect(genuine)?.equals(plaintext) === true;
    const truncatedRejected = tamperReceiver.unprotect(
        genuine.subarray(0, genuine.length - 1),
    ) === null;
    const wrongKeys = deriveSrtpMockSessionKeys(randomBytes(16), randomBytes(14));
    const wrongKeyRejected = createSrtpMockReceiver(wrongKeys, ssrc).unprotect(genuine) === null;
    const wrongSsrcRejected = createSrtpMockReceiver(keys, ssrc ^ 1).unprotect(genuine) === null;

    const orderSender = createSrtpMockSender(keys, ssrc, 100);
    const orderReceiver = createSrtpMockReceiver(keys, ssrc);
    const ordered = [0, 1, 2].map((step) => orderSender.protect(plaintext, step * 960));
    const outOfOrderOk = orderReceiver.unprotect(ordered[2])?.equals(plaintext) === true
        && orderReceiver.unprotect(ordered[0])?.equals(plaintext) === true
        && orderReceiver.unprotect(ordered[1])?.equals(plaintext) === true
        && orderReceiver.unprotect(ordered[0]) === null;

    const oldSender = createSrtpMockSender(keys, ssrc, 1000);
    const oldReceiver = createSrtpMockReceiver(keys, ssrc);
    const oldPackets = Array.from(
        { length: SRTP_REPLAY_WINDOW + 6 },
        (_, step) => oldSender.protect(plaintext, step * 960),
    );
    const newestAccepted = oldReceiver.unprotect(oldPackets.at(-1))?.equals(plaintext) === true;
    const tooOldRejected = newestAccepted && oldReceiver.unprotect(oldPackets[0]) === null;

    return {
        headerBytes: SRTP_HEADER_BYTES,
        cipherBytes: ciphertextOf(packets[0]).length,
        authTagBytes: SRTP_AUTH_TAG_BYTES,
        packetBytes: packets[0].length,
        roundtripOk,
        rocRolloverOk: roundtripOk
            && packets[1].readUInt16BE(2) === 0xffff
            && packets[2].readUInt16BE(2) === 0,
        authOk: roundtripOk,
        tamperRejected,
        headerTamperRejected,
        truncatedRejected,
        wrongKeyRejected,
        wrongSsrcRejected,
        replayRejected,
        tamperDoesNotPoisonReplay,
        outOfOrderOk,
        tooOldRejected,
        ivUniquePerPacket,
    };
}
