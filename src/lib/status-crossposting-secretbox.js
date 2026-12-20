/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Status crossposting secretbox mock and AB probe.
 *
 * WA Web carries a crossposting stack (WAWebCrossposting*,
 * WAWebCryptoCrosspostingUtil) for sharing a status to a
 * linked account, gated on this account by AB props. Baileys
 * checked first: it has no crossposting, secretbox, or
 * XSalsa20-Poly1305 surface, and neither does the bot's
 * dependency set, so a wire-compatible secretbox cannot be
 * built from what is installed.
 *
 * This therefore does two safe things only: probe the AB
 * gates read-only, and mock the envelope shape locally with
 * a 24-byte nonce and an HKDF-derived AES-256-GCM key,
 * explicitly not wire-compatible and never issued, uploaded,
 * or sent anywhere. The mock exists to pin framing, tamper
 * failure, and domain separation before any real issuance
 * design is approved.
 */

export const CROSSPOSTING_AB_PROPS = [
    'web_status_crossposting_enabled',
    'waweb_crossposting_attributions',
    'web_crosspost_settings_sync',
];

const ENVELOPE_VERSION = 1;
const NONCE_BYTES = 24;
const TAG_BYTES = 16;
const HKDF_INFO = 'itsuki-status-crossposting-secretbox-mock';

function deriveKey(sharedSecret) {
    return Buffer.from(hkdfSync('sha256', sharedSecret, Buffer.alloc(0), HKDF_INFO, 32));
}

/**
 * Seal a mock crossposting payload. Local only; the result
 * is not a WhatsApp secretbox and must not be transmitted.
 *
 * @param {Buffer} sharedSecret - Throwaway mock secret.
 * @param {Buffer} plaintext - Mock payload.
 * @returns {Buffer} version | nonce | ciphertext | tag.
 */
export function sealCrosspostingMock(sharedSecret, plaintext) {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', deriveKey(sharedSecret), nonce.subarray(0, 12));
    cipher.setAAD(Buffer.from([ENVELOPE_VERSION]));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Buffer.concat([
        Buffer.from([ENVELOPE_VERSION]),
        nonce,
        ciphertext,
        cipher.getAuthTag(),
    ]);
}

/**
 * Open a mock envelope from sealCrosspostingMock.
 *
 * @param {Buffer} sharedSecret - Throwaway mock secret.
 * @param {Buffer} envelope - Sealed mock envelope.
 * @returns {Buffer} Plaintext; throws on tamper/version.
 */
export function openCrosspostingMock(sharedSecret, envelope) {
    const bytes = Buffer.from(envelope ?? []);
    if (bytes.length < 1 + NONCE_BYTES + TAG_BYTES || bytes[0] !== ENVELOPE_VERSION) {
        throw new Error('envelope mock tidak dikenal');
    }
    const nonce = bytes.subarray(1, 1 + NONCE_BYTES);
    const tag = bytes.subarray(bytes.length - TAG_BYTES);
    const ciphertext = bytes.subarray(1 + NONCE_BYTES, bytes.length - TAG_BYTES);
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(sharedSecret), nonce.subarray(0, 12));
    decipher.setAAD(Buffer.from([ENVELOPE_VERSION]));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/**
 * Probe crossposting AB gates through an injected reader
 * (the bot passes getAbProp bound to the socket).
 *
 * @param {(name: string) => Promise<string | null>} readAbProp
 * @returns {Promise<object[]>} Per-prop values.
 */
export async function probeCrosspostingAb(readAbProp) {
    const results = [];
    for (const name of CROSSPOSTING_AB_PROPS) {
        let value;
        let error;
        try {
            value = await readAbProp(name);
        } catch (caught) {
            error = caught?.message ?? String(caught);
        }
        results.push({ name, value: value ?? null, error });
    }
    return results;
}

/**
 * Mock self-test: roundtrip, tamper failure, wrong secret,
 * and AB probe over a fake reader. No issuance anywhere.
 *
 * @returns {Promise<{ok: boolean, checks: string[]}>} Result.
 */
export async function crosspostingSecretboxMockSelfTest() {
    const secret = randomBytes(32);
    const plaintext = Buffer.from('status-crossposting-mock-payload');
    const envelope = sealCrosspostingMock(secret, plaintext);
    const roundtrip = openCrosspostingMock(secret, envelope).equals(plaintext);
    const tampered = Buffer.from(envelope);
    tampered[tampered.length - TAG_BYTES - 1] ^= 1;
    let tamperRejected = false;
    try {
        openCrosspostingMock(secret, tampered);
    } catch {
        tamperRejected = true;
    }
    let wrongSecretRejected = false;
    try {
        openCrosspostingMock(randomBytes(32), envelope);
    } catch {
        wrongSecretRejected = true;
    }
    const ab = await probeCrosspostingAb(async (name) => (name.includes('enabled') ? 'true' : null));
    const checks = [
        `envelope mock: ${envelope.length} byte (versi+nonce ${NONCE_BYTES}+ct+tag ${TAG_BYTES}), roundtrip ${roundtrip}`,
        `tamper ditolak: ${tamperRejected}, secret salah ditolak: ${wrongSecretRejected}`,
        `probe AB mock: ${ab.map((entry) => `${entry.name}=${entry.value ?? '(tidak ada)'}`).join(', ')}`,
        'tidak ada issuance/upload/kirim; AES-GCM mock bukan secretbox wire-compatible',
    ];
    const ok = roundtrip && tamperRejected && wrongSecretRejected && ab.length === 3;
    return { ok, checks };
}
