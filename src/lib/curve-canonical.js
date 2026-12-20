/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { deviceJids, identityKeysFor, resolveForms } from './security-code.js';

/**
 * Curve25519 canonical-key check, WA Web's
 * WACryptoCurveKeyCanonicalCheck exactly. Baileys 7.2.4 has
 * no canonical/torsion check anywhere in lib or WAProto
 * (grep sharedPrekey/statelessSession/torsion/isCanonical:
 * no hits; Curve in lib/Utils/crypto.js only generates,
 * agrees, signs, verifies), so the WA Web arithmetic is
 * transcribed here with its own constants
 * (WACryptoCurveConstants) and formulas
 * (WACryptoCurveTransformations, WACryptoCurveEncoding,
 * WACryptoCurveEd25519PointOps):
 *
 * isCanonical(u) = isTorsionFree(u) && isInRange(u), where
 * isInRange demands the little-endian integer u < p
 * (p = 2^255 - 19, so non-canonical encodings u + p fail),
 * and isTorsionFree maps u to Edwards y = (u - 1) / (u + 1)
 * (u reduced mod p first, u = -1 throws), decompresses the
 * Ed25519 point with sign bit 0 (twist points throw: no
 * square root for x), multiplies by the group order L, and
 * demands the identity point. Small-order points therefore
 * fail without a blacklist: L * P is not the identity.
 * Any throw means not torsion-free, as in WA Web.
 *
 * Only verdicts leave this module, never key material.
 */

const P = BigInt('0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffed');
const I = BigInt('19681161376707505956807079304988542015446066515923890162744021073123829784752');
const D = BigInt('0x52036cee2b6ffe738cc740797779e89800700a4d4141d8ab75eb4dca135978a3');
const A = BigInt('0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffec');
const L = BigInt('7237005577332262213973186563042994240857116359379907606001950938285454250989');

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
    let rest = value;
    for (let index = 0; index < 32; index += 1) {
        bytes[index] = Number(rest & 255n);
        rest >>= 8n;
    }
    return bytes;
}

function sqrtRatio(numerator, denominator) {
    const ratio = mod(numerator * invMod(denominator));
    let root = powMod(ratio, (P + 3n) >> 3n);
    if (mod(root * root) !== ratio) {
        root = mod(root * I);
        if (mod(root * root) !== ratio) {
            throw new Error('Montgomery u is on the twist (no sqrt for v)');
        }
    }
    return root;
}

function toEdwardsCompressed(uBytes) {
    const u = mod(bytesToBigIntLE(uBytes));
    if (u === P - 1n) {
        throw new Error('u == -1 (mod p): cannot convert');
    }
    return bigIntTo32LE(mod(mod(u - 1n) * invMod(mod(u + 1n))));
}

function decompressEd25519(compressed) {
    if (!(compressed instanceof Uint8Array) || compressed.length !== 32) {
        throw new Error('Compressed Ed25519 key is not 32 bytes');
    }
    const signBitSet = (compressed[31] & 128) !== 0;
    const masked = compressed.slice();
    masked[31] &= 127;
    const y = mod(bytesToBigIntLE(masked));
    const ySquared = mod(y * y);
    let x = sqrtRatio(mod(ySquared - 1n), mod(D * ySquared + 1n));
    if ((x & 1n) !== (signBitSet ? 1n : 0n)) {
        x = mod(-x);
    }
    if (x === 0n && signBitSet) {
        throw new Error('x coord is 0 but sign bit set');
    }
    return { x, y };
}

function affineToExtended(x, y) {
    return { X: x, Y: y, Z: 1n, T: mod(x * y) };
}

function addPoints(point, other) {
    const a = mod(point.X * other.X);
    const b = mod(point.Y * other.Y);
    const c = mod(point.T * D * other.T);
    const d = mod(point.Z * other.Z);
    const e = mod((point.X + point.Y) * (other.X + other.Y) - a - b);
    const f = mod(d - c);
    const g = mod(d + c);
    const h = mod(b - A * a);
    return { X: mod(e * f), Y: mod(g * h), Z: mod(f * g), T: mod(e * h) };
}

function doublePoint(point) {
    const a = mod(point.X * point.X);
    const b = mod(point.Y * point.Y);
    const c = mod(2n * mod(point.Z * point.Z));
    const d = mod(A * a);
    const sum = point.X + point.Y;
    const e = mod(mod(sum * sum) - a - b);
    const g = mod(d + b);
    const f = mod(g - c);
    const h = mod(d - b);
    return { X: mod(e * f), Y: mod(g * h), Z: mod(f * g), T: mod(e * h) };
}

function scalarMult(point, scalar) {
    let result = { X: 0n, Y: 1n, Z: 1n, T: 0n };
    let factor = point;
    let power = scalar;
    while (power > 0n) {
        if (power & 1n) {
            result = addPoints(result, factor);
        }
        factor = doublePoint(factor);
        power >>= 1n;
    }
    return result;
}

function isIdentityPoint(point) {
    return mod(point.X * 1n) === mod(0n * point.Z)
        && mod(point.Y * 1n) === mod(1n * point.Z);
}

/**
 * Stored keys may carry the Signal 0x05 prefix (33 bytes)
 * and persisted creds may revive as base64 or {type,data}.
 *
 * @param {*} key - Candidate public key in any stored form.
 * @returns {Buffer | undefined} 32-byte curve key.
 */
export function normalizeCurveKey(key) {
    if (!key) {
        return undefined;
    }
    let buff;
    if (typeof key === 'string') {
        buff = Buffer.from(key, 'base64');
    } else if (Array.isArray(key.data)) {
        buff = Buffer.from(key.data);
    } else {
        buff = Buffer.from(key);
    }
    if (buff.length === 33 && buff[0] === 5) {
        buff = buff.subarray(1);
    }
    return buff.length === 32 ? buff : undefined;
}

/**
 * WA Web isInRange: the little-endian integer is below p.
 *
 * @param {Buffer} key - 32-byte Montgomery u coordinate.
 * @returns {boolean} True when u < p.
 */
export function isCurveKeyInRange(key) {
    return bytesToBigIntLE(key) < P;
}

/**
 * WA Web isTorsionFree: L * P is the identity point.
 *
 * @param {Buffer} key - 32-byte Montgomery u coordinate.
 * @returns {boolean} True when torsion-free; throws become false.
 */
export function isCurveKeyTorsionFree(key) {
    try {
        const { x, y } = decompressEd25519(toEdwardsCompressed(key));
        return isIdentityPoint(scalarMult(affineToExtended(x, y), L));
    } catch {
        return false;
    }
}

/**
 * Full canonical verdict for one public key.
 *
 * @param {*} key - Candidate public key in any stored form.
 * @returns {{present: boolean, canonical: boolean, inRange?: boolean, torsionFree?: boolean, reason: string}} Verdict only.
 */
export function checkCurveKey(key) {
    const normalized = normalizeCurveKey(key);
    if (!normalized) {
        return {
            present: Boolean(key),
            canonical: false,
            reason: key ? 'bukan kunci curve 32 byte' : 'kunci tidak ada',
        };
    }
    const inRange = isCurveKeyInRange(normalized);
    const torsionFree = isCurveKeyTorsionFree(normalized);
    const canonical = torsionFree && inRange;
    return {
        present: true,
        canonical,
        inRange,
        torsionFree,
        reason: canonical
            ? 'u < p dan bebas torsi'
            : !inRange && !torsionFree
                ? 'u >= p dan tidak bebas torsi (small-order/twist)'
                : !inRange
                    ? 'u >= p (encoding non-canonical)'
                    : 'tidak bebas torsi (small-order/twist)',
    };
}

/**
 * Check the bot's own identity and signed pre-key, plus a
 * target contact's device identity keys already in the
 * store when a target is given. Read-only: no session is
 * asserted or fetched, so a contact never messaged simply
 * has no stored keys to check.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} [targetJid] - Peer user JID, PN or LID form.
 * @returns {Promise<object>} Own verdicts and optional target verdicts.
 */
export async function collectCurveChecks(suki, targetJid) {
    const creds = suki.authState?.creds ?? {};
    const result = {
        ownIdentity: checkCurveKey(creds.signedIdentityKey?.public),
        ownSignedPreKey: {
            keyId: creds.signedPreKey?.keyId,
            ...checkCurveKey(creds.signedPreKey?.keyPair?.public),
        },
        target: undefined,
    };
    if (targetJid) {
        const forms = await resolveForms(suki, targetJid);
        const wire = forms.lid ?? forms.pn;
        const devices = await deviceJids(suki, wire);
        const keys = await identityKeysFor(suki, devices);
        result.target = {
            wireJid: wire,
            devices: devices.map((jid, index) => ({
                jid,
                ...checkCurveKey(keys[index]),
            })),
        };
    }
    return result;
}
