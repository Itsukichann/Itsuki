/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash, randomBytes } from 'node:crypto';
import { getBinaryNodeChild, getBinaryNodeChildren } from '@whiskeysockets/baileys';

import {
    classifyAcsIssuance,
    classifyAcsResponseShape,
} from './credential-issuance-preflight.js';

/**
 * ACS blinded credential probe, one issuance per explicit
 * call. WA Web's legacy path (WAWebFetchACSTokens,
 * WASmaxOutPrivatestatsSignCredentialRequest,
 * WASmaxInPrivatestatsSignCredentialResponseSuccess,
 * WAACSTokenUtils, WAWamPrivateStatsToken,
 * WACryptoEd25519) sends exactly one stanza:
 * iq type=get, xmlns privatestats, to s.whatsapp.net,
 * child sign_credential version="2" holding
 * blinded_credential (32 bytes) and project_name.
 * Success replies carry sign_credential with t plus
 * signed_credential, acs_public_key and dleq_proof c/s,
 * each 32 bytes, and the echoed project_name.
 *
 * Blind math, transcribed from WAWamPrivateStatsToken:
 * token and blinding factor are 32 random bytes each;
 * blinded = pack(hashToPoint(token) + clamp(factor) * B)
 * where hashToPoint is SHA-512, Elligator2 on Curve25519
 * (u = 2), Montgomery-to-Edwards conversion, times the
 * cofactor 8. Unblinding is
 * pack(signedPoint + clamp(factor) * (-acsPublicKey)),
 * and the shared secret is SHA-512(token || unblinded).
 *
 * Baileys 7.2.4 has no ACS code, so the stanza and the
 * point arithmetic are built here. WA Web retries and
 * farms batches of tokens per project; this probe never
 * does: one iq per call, no retry, and only metadata
 * leaves the module. The token, factor, signed and
 * unblinded credentials and the shared secret are never
 * shown, logged, or stored, and nothing is redeemed.
 */

const QUERY_TIMEOUT_MS = 20000;

export const ACS_PROJECTS = [
    'WA_StatusMusic',
    'WA_StatusMusicReporting',
    'WA_ChannelsMusic',
    'WA_ChatsMusic',
    'WA_ChatsMusicReporting',
    'WA_ChannelsForwardCounter',
];

const P = BigInt('0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffed');
const D = BigInt('0x52036cee2b6ffe738cc740797779e89800700a4d4141d8ab75eb4dca135978a3');
const SQRT_M1 = BigInt('19681161376707505956807079304988542015446066515923890162744021073123829784752');
const SQRT_NEG_A_PLUS_2 = bytesToBigIntLE(new Uint8Array([
    6, 126, 69, 255, 170, 4, 110, 204, 130, 26, 125, 75, 209, 211, 161, 197,
    126, 79, 252, 3, 220, 8, 123, 210, 187, 6, 160, 96, 244, 237, 38, 15,
]));

function mod(value) {
    return ((value % P) + P) % P;
}

function powMod(base, exponent) {
    let result = 1n;
    let factor = mod(base);
    let power = exponent;
    while (power > 0n) {
        if (power & 1n) {
            result = mod(result * factor);
        }
        factor = mod(factor * factor);
        power >>= 1n;
    }
    return result;
}

function invMod(value) {
    return powMod(value, P - 2n);
}

function bytesToBigIntLE(bytes) {
    let value = 0n;
    for (let index = 0; index < bytes.length; index += 1) {
        value |= BigInt(bytes[index]) << (8n * BigInt(index));
    }
    return value;
}

function bigIntTo32LE(value) {
    const bytes = new Uint8Array(32);
    let rest = mod(value);
    for (let index = 0; index < 32; index += 1) {
        bytes[index] = Number(rest & 255n);
        rest >>= 8n;
    }
    return bytes;
}

function addPoints(point, other) {
    const x1x2 = mod(point.x * other.x);
    const y1y2 = mod(point.y * other.y);
    const t = mod(D * x1x2 * y1y2);
    return {
        x: mod(mod(point.x * other.y + other.x * point.y) * invMod(mod(1n + t))),
        y: mod(mod(y1y2 + x1x2) * invMod(mod(1n - t))),
    };
}

function scalarMult(point, scalar) {
    let result = { x: 0n, y: 1n };
    let factor = point;
    let power = scalar;
    while (power > 0n) {
        if (power & 1n) {
            result = addPoints(result, factor);
        }
        factor = addPoints(factor, factor);
        power >>= 1n;
    }
    return result;
}

function decompress(compressed) {
    if (!(compressed instanceof Uint8Array) || compressed.length !== 32) {
        throw new Error('compressed point is not 32 bytes');
    }
    const signBitSet = (compressed[31] & 128) !== 0;
    const masked = compressed.slice();
    masked[31] &= 127;
    const y = mod(bytesToBigIntLE(masked));
    const ySquared = mod(y * y);
    const ratio = mod(mod(ySquared - 1n) * invMod(mod(D * ySquared + 1n)));
    let x = powMod(ratio, (P + 3n) >> 3n);
    if (mod(x * x) !== ratio) {
        x = mod(x * SQRT_M1);
        if (mod(x * x) !== ratio) {
            throw new Error('point is not on the curve');
        }
    }
    if ((x & 1n) !== (signBitSet ? 1n : 0n)) {
        x = mod(-x);
    }
    if (x === 0n && signBitSet) {
        throw new Error('x coord is 0 but sign bit set');
    }
    return { x, y };
}

function compress(point) {
    const bytes = bigIntTo32LE(point.y);
    if (point.x & 1n) {
        bytes[31] |= 128;
    }
    return Buffer.from(bytes);
}

function basePoint() {
    const y = mod(4n * invMod(5n));
    const ySquared = mod(y * y);
    const ratio = mod(mod(ySquared - 1n) * invMod(mod(D * ySquared + 1n)));
    let x = powMod(ratio, (P + 3n) >> 3n);
    if (mod(x * x) !== ratio) {
        x = mod(x * SQRT_M1);
    }
    if (x & 1n) {
        x = mod(-x);
    }
    return { x, y };
}

function clampScalar(factor) {
    const clamped = Uint8Array.from(factor);
    clamped[0] &= 248;
    clamped[31] &= 127;
    clamped[31] |= 64;
    return bytesToBigIntLE(clamped);
}

/**
 * WA Web hashToPoint: SHA-512, Elligator2, cofactor 8.
 *
 * @param {Uint8Array} token - 32-byte token.
 * @returns {{x: bigint, y: bigint}} Edwards point.
 */
export function hashToPoint(token) {
    const hash = createHash('sha512').update(token).digest();
    const sign = hash[31] >> 7;
    hash[31] &= 127;
    const r = mod(bytesToBigIntLE(hash.subarray(0, 32)));
    let montgomeryX = mod(-486662n * invMod(mod(1n + 2n * mod(r * r))));
    const rhs = mod(montgomeryX * mod(mod(montgomeryX * montgomeryX) + 486662n * montgomeryX + 1n));
    if (powMod(rhs, (P - 1n) >> 1n) !== 1n) {
        montgomeryX = mod(-mod(montgomeryX + 486662n));
    }
    const curveRhs = mod(montgomeryX * mod(mod(montgomeryX * montgomeryX) + 486662n * montgomeryX + 1n));
    let root = mod(curveRhs * powMod(curveRhs, (P - 5n) >> 3n));
    if (mod(root * root) !== curveRhs) {
        root = mod(root * SQRT_M1);
    }
    let x = mod(montgomeryX * SQRT_NEG_A_PLUS_2 * invMod(root));
    const y = mod(mod(montgomeryX - 1n) * invMod(mod(montgomeryX + 1n)));
    if (Number(x & 1n) !== sign) {
        x = mod(-x);
    }
    return scalarMult({ x, y }, 8n);
}

/**
 * @param {Uint8Array} token - 32-byte token.
 * @param {Uint8Array} factor - 32-byte blinding factor.
 * @returns {Buffer} Blinded credential, 32 bytes.
 */
export function blindToken(token, factor) {
    return compress(addPoints(hashToPoint(token), scalarMult(basePoint(), clampScalar(factor))));
}

/**
 * @param {Uint8Array} signedCredential - 32-byte signed blinded credential.
 * @param {Uint8Array} factor - The blinding factor used.
 * @param {Uint8Array} acsPublicKey - 32-byte ACS public key.
 * @returns {Buffer} Unblinded credential, 32 bytes.
 */
export function unblindToken(signedCredential, factor, acsPublicKey) {
    const signed = decompress(Uint8Array.from(signedCredential));
    const negatedKey = decompress(Uint8Array.from(acsPublicKey));
    negatedKey.x = mod(-negatedKey.x);
    return compress(addPoints(signed, scalarMult(negatedKey, clampScalar(factor))));
}

/**
 * Build the sign_credential iq in WA Web's shape.
 *
 * @param {string} id - Iq stanza id.
 * @param {string} project - ACS project name.
 * @param {Buffer} blindedCredential - 32-byte blinded credential.
 * @returns {object} Binary node ready for suki.query.
 */
export function buildAcsProbeStanza(id, project, blindedCredential) {
    return {
        tag: 'iq',
        attrs: {
            id,
            type: 'get',
            to: 's.whatsapp.net',
            xmlns: 'privatestats',
        },
        content: [{
            tag: 'sign_credential',
            attrs: { version: '2' },
            content: [
                { tag: 'blinded_credential', attrs: {}, content: blindedCredential },
                { tag: 'project_name', attrs: {}, content: project },
            ],
        }],
    };
}

function contentBytes(node) {
    const content = node?.content;
    if (Buffer.isBuffer(content)) {
        return content;
    }
    if (content instanceof Uint8Array) {
        return Buffer.from(content);
    }
    if (typeof content === 'string') {
        return Buffer.from(content);
    }
    return undefined;
}

function fingerprint(bytes) {
    return createHash('sha256').update(bytes).digest('hex').slice(0, 16);
}

/**
 * Metadata of a sign_credential reply, plus the unblind
 * verdict when the reply carries a usable credential.
 * Credential bytes themselves are never returned.
 *
 * @param {object} node - Iq result node.
 * @param {object} secrets - Local token and factor.
 * @param {Uint8Array} secrets.token - 32-byte token.
 * @param {Uint8Array} secrets.factor - 32-byte blinding factor.
 * @param {string} [expectedProject] - Project the iq requested.
 * @returns {object} Verdict with metadata only.
 */
export function parseAcsProbeResponse(node, secrets, expectedProject) {
    const error = getBinaryNodeChild(node, 'error');
    if (error) {
        return {
            sent: true,
            ok: false,
            errorCode: Number(error.attrs?.code) || undefined,
            errorText: error.attrs?.text,
        };
    }
    const signCredential = getBinaryNodeChild(node, 'sign_credential');
    if (!signCredential) {
        const childTags = getBinaryNodeChildren(node).map((child) => child.tag);
        return { sent: true, ok: false, errorText: `sign_credential tidak ada di balasan (anak: ${childTags.join(', ') || '-'})` };
    }
    const signed = contentBytes(getBinaryNodeChild(signCredential, 'signed_credential'));
    const publicKey = contentBytes(getBinaryNodeChild(signCredential, 'acs_public_key'));
    const proof = getBinaryNodeChild(signCredential, 'dleq_proof');
    const proofC = contentBytes(proof && getBinaryNodeChild(proof, 'c'));
    const proofS = contentBytes(proof && getBinaryNodeChild(proof, 's'));
    const projectNode = getBinaryNodeChild(signCredential, 'project_name');
    const projectBytes = contentBytes(projectNode);
    const result = {
        sent: true,
        ok: false,
        t: Number(signCredential.attrs?.t) || undefined,
        projectEcho: projectBytes?.toString('utf8'),
        signedBytes: signed?.length,
        publicKeyBytes: publicKey?.length,
        publicKeyFingerprint: publicKey?.length ? fingerprint(publicKey) : undefined,
        proofCBytes: proofC?.length,
        proofSBytes: proofS?.length,
        unblindOk: false,
        sharedSecretFingerprint: undefined,
    };
    if (signed?.length === 32 && publicKey?.length === 32 && secrets) {
        try {
            const unblinded = unblindToken(signed, secrets.factor, publicKey);
            const sharedSecret = createHash('sha512')
                .update(Buffer.concat([Buffer.from(secrets.token), unblinded]))
                .digest();
            result.unblindOk = true;
            result.sharedSecretFingerprint = fingerprint(sharedSecret);
        } catch {
            result.unblindOk = false;
        }
    }
    const shape = classifyAcsResponseShape({ ...result, expectedProject });
    return { ...result, ...shape };
}

/**
 * @param {object} suki - Baileys socket.
 * @returns {boolean} True when a probe iq could be sent.
 */
export function acsSocketReady(suki) {
    return Boolean(suki?.user?.id
        && typeof suki?.query === 'function'
        && typeof suki?.generateMessageTag === 'function');
}

/**
 * Send exactly one sign_credential iq. No retry: a
 * refusal or timeout is the probe result.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} [project] - ACS project, default WA_StatusMusic.
 * @returns {Promise<object>} Response metadata only.
 */
export async function probeAcsCredential(suki, project = 'WA_StatusMusic') {
    const preflight = classifyAcsIssuance({
        project,
        knownProjects: ACS_PROJECTS,
        socketReady: acsSocketReady(suki),
        explicitMintRequest: true,
    });
    if (!preflight.issuanceReady) {
        throw new Error(`preflight ACS gagal: ${preflight.blockers.join('; ')}`);
    }
    const token = randomBytes(32);
    const factor = randomBytes(32);
    try {
        const blinded = blindToken(token, factor);
        const result = await suki.query(
            buildAcsProbeStanza(suki.generateMessageTag(), project, blinded),
            QUERY_TIMEOUT_MS,
        );
        return { project, ...parseAcsProbeResponse(result, { token, factor }, project) };
    } finally {
        token.fill(0);
        factor.fill(0);
    }
}
