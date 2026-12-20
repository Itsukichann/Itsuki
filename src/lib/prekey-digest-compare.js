/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Read-only full comparison of the server key-bundle digest.
 * Baileys 7.2.4 digestKeyBundle (lib/Socket/socket.js) only
 * checks that a digest node exists and uploads pre-keys when
 * it does not, so it is never called here: this sends the same
 * encrypt/digest get iq itself, extracts whatever digest bytes
 * the server returns, and compares them in full against every
 * locally computable candidate construction from creds. No
 * match is reported as indeterminate, never as a failure that
 * triggers an upload, and no key material leaves this module.
 */

function bytesOf(value) {
    if (value instanceof Uint8Array) {
        return Buffer.from(value);
    }
    if (Array.isArray(value?.data)) {
        return Buffer.from(value.data);
    }
    if (typeof value === 'string' && value) {
        return Buffer.from(value, 'base64');
    }
    return undefined;
}

function sha256(...parts) {
    const hash = createHash('sha256');
    for (const part of parts) {
        hash.update(part);
    }
    return hash.digest();
}

/**
 * Local digest candidates from creds public keys.
 *
 * @param {object} creds - Baileys creds.
 * @returns {Array<{name: string, digest: Buffer}>} Candidates.
 */
export function localDigestCandidates(creds) {
    const identity = bytesOf(creds?.signedIdentityKey?.public);
    const signed = bytesOf(creds?.signedPreKey?.keyPair?.public);
    const signature = bytesOf(creds?.signedPreKey?.signature);
    const candidates = [];
    const add = (name, digest) => candidates.push({ name, digest });
    if (identity) {
        add('sha256(identity)', sha256(identity));
        add('sha256(0x05||identity)', sha256(Buffer.from([5]), identity));
    }
    if (signed) {
        add('sha256(signedPreKey)', sha256(signed));
        add('sha256(0x05||signedPreKey)', sha256(Buffer.from([5]), signed));
    }
    if (identity && signed) {
        add('sha256(identity||signedPreKey)', sha256(identity, signed));
        add('sha256(signedPreKey||identity)', sha256(signed, identity));
        add('sha256(0x05identity||0x05signedPreKey)',
            sha256(Buffer.from([5]), identity, Buffer.from([5]), signed));
    }
    if (identity && signed && signature) {
        add('sha256(identity||signedPreKey||signature)',
            sha256(identity, signed, signature));
    }
    return candidates;
}

/**
 * Extract digest bytes from an encrypt/digest iq result.
 *
 * @param {object} result - Binary node iq result.
 * @returns {Buffer | undefined} Server digest bytes, if carried.
 */
export function serverDigestBytes(result) {
    const node = (Array.isArray(result?.content) ? result.content : [])
        .find((child) => child?.tag === 'digest');
    if (!node) {
        return undefined;
    }
    return bytesOf(node.content)
        ?? bytesOf(node.attrs?.digest)
        ?? bytesOf(node.attrs?.hash)
        ?? bytesOf(node.attrs?.value);
}

/**
 * Compare a server digest against local candidates in full.
 *
 * @param {Buffer | undefined} serverDigest - Server digest bytes.
 * @param {Array<{name: string, digest: Buffer}>} candidates - Local candidates.
 * @returns {object} Verdict; digest itself is fingerprinted only.
 */
export function comparePreKeyDigest(serverDigest, candidates) {
    if (!serverDigest?.length) {
        return { verdict: 'no-digest-bytes', matched: undefined, candidates: candidates.length };
    }
    const matched = candidates.find((candidate) => candidate.digest.length === serverDigest.length
        && timingSafeEqual(candidate.digest, serverDigest));
    return {
        verdict: matched ? 'match' : 'indeterminate',
        matched: matched?.name,
        serverDigestBytes: serverDigest.length,
        serverDigestFingerprint: sha256(serverDigest).toString('hex').slice(0, 16),
        candidates: candidates.length,
    };
}

/**
 * Fetch and compare the digest, read-only.
 *
 * @param {object} suki - Baileys socket.
 * @returns {Promise<object>} Comparison verdict plus local ids.
 */
export async function fetchPreKeyDigestComparison(suki) {
    const result = await suki.query({
        tag: 'iq',
        attrs: {
            id: suki.generateMessageTag(),
            to: 's.whatsapp.net',
            type: 'get',
            xmlns: 'encrypt',
        },
        content: [{ tag: 'digest', attrs: {} }],
    });
    const creds = suki.authState?.creds ?? {};
    return {
        ...comparePreKeyDigest(serverDigestBytes(result), localDigestCandidates(creds)),
        signedPreKeyId: creds.signedPreKey?.keyId,
        registrationId: creds.registrationId,
    };
}
