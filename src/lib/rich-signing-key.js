/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Itsuki-owned Ed25519 signing key for AIRich responses. The
 * keypair lives beside the bot session (session/ by default,
 * never in the repository): the private PEM is created once
 * with mode 0600 and never overwritten, printed, or sent; the
 * public PEM is safe to distribute to verifiers. This signs
 * Itsuki's own rich responses only and cannot authenticate as
 * Meta AI.
 */

export const RICH_SIGNING_KEY_ID = 'itsuki-main';

const PRIVATE_NAME = 'itsuki-signing-private.pem';
const PUBLIC_NAME = 'itsuki-signing-public.pem';

/**
 * @param {string} publicKeyPem - SPKI PEM.
 * @returns {string} Short SHA-256 fingerprint of the DER key.
 */
export function richPublicKeyFingerprint(publicKeyPem) {
    const der = createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
    return createHash('sha256').update(der).digest('hex').slice(0, 32);
}

/**
 * Load the signing keypair, generating it on first use. An
 * existing private key is never replaced; a missing public
 * file is re-derived from the private key.
 *
 * @param {string} [dir] - Key directory, default session/.
 * @returns {Promise<{privateKeyPem: string, publicKeyPem: string, keyId: string, fingerprint: string, created: boolean}>} Keypair and metadata.
 */
export async function loadOrCreateRichSigningKey(dir = 'session') {
    await mkdir(dir, { recursive: true });
    const privatePath = join(dir, PRIVATE_NAME);
    const publicPath = join(dir, PUBLIC_NAME);
    let privateKeyPem = null;
    let created = false;
    try {
        privateKeyPem = await readFile(privatePath, 'utf8');
    } catch (error) {
        if (error?.code !== 'ENOENT') {
            throw error;
        }
    }
    if (!privateKeyPem) {
        const pair = generateKeyPairSync('ed25519', {
            privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
            publicKeyEncoding: { type: 'spki', format: 'pem' },
        });
        try {
            await writeFile(privatePath, pair.privateKey, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
            privateKeyPem = pair.privateKey;
            created = true;
        } catch (error) {
            if (error?.code !== 'EEXIST') {
                throw error;
            }
            privateKeyPem = await readFile(privatePath, 'utf8');
        }
    }
    const privateKey = createPrivateKey(privateKeyPem);
    if (privateKey.asymmetricKeyType !== 'ed25519') {
        throw new Error(`rich signing key is not Ed25519: ${privateKey.asymmetricKeyType ?? 'unknown'}`);
    }
    const publicKeyPem = createPublicKey(privateKey)
        .export({ type: 'spki', format: 'pem' })
        .toString();
    try {
        await writeFile(publicPath, publicKeyPem, { encoding: 'utf8', flag: 'wx', mode: 0o644 });
    } catch (error) {
        if (error?.code !== 'EEXIST') {
            throw error;
        }
    }
    return {
        privateKeyPem,
        publicKeyPem,
        keyId: RICH_SIGNING_KEY_ID,
        fingerprint: richPublicKeyFingerprint(publicKeyPem),
        created,
    };
}
