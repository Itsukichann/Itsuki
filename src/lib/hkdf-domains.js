/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { randomBytes } from 'node:crypto';
import { aesDecryptGCM, aesEncryptGCM, hkdf, hkdfInfoKey } from '@whiskeysockets/baileys';

/**
 * Media HKDF info domains WA Web returns from
 * WAWebCryptoMediaTypeInfo (type strings from
 * WAWebMmsMediaTypes) that Baileys 7.2.4
 * MEDIA_HKDF_KEY_MAPPING does not carry yet. Native ads use
 * the bare info strings ads-image/ads-video, so they need a
 * MEDIA_HKDF_INFO_OVERRIDES entry: a plain mapping value
 * would be wrapped into "WhatsApp ads-image Keys". MAIBA
 * files reuse the document domain. Preview returns
 * undefined in WA Web (same branch as biz-cover-photo and
 * native_flow), meaning no media keys are derived for it,
 * so it must not gain a mapping entry that fabricates one.
 * The self-test derives keys exactly like Baileys
 * getMediaKeys (HKDF to 112 bytes, iv/cipherKey/macKey
 * slices) with the exact info string, then round-trips
 * AES-GCM; no key material ever leaves this module.
 */

export const HKDF_DOMAINS = [
    {
        type: 'ads-image',
        info: 'ads-image',
        mapping: 'ads-image',
        override: 'ads-image',
        note: 'native ad image, info string bare tanpa bungkus WhatsApp ... Keys',
    },
    {
        type: 'ads-video',
        info: 'ads-video',
        mapping: 'ads-video',
        override: 'ads-video',
        note: 'native ad video, info string bare tanpa bungkus WhatsApp ... Keys',
    },
    {
        type: 'maiba-file',
        info: 'WhatsApp Document Keys',
        mapping: 'Document',
        override: undefined,
        note: 'file MAIBA memakai domain document yang sama',
    },
    {
        type: 'preview',
        info: undefined,
        mapping: undefined,
        override: undefined,
        note: 'WA Web mengembalikan undefined: tidak ada media key yang diturunkan untuk preview',
    },
];

function deriveKeys(mediaKey, info) {
    const expanded = Buffer.from(hkdf(mediaKey, 112, { info }));
    return {
        iv: expanded.subarray(0, 16),
        cipherKey: expanded.subarray(16, 48),
        macKey: expanded.subarray(48, 80),
    };
}

/**
 * @returns {Array<object>} Per-domain self-test verdicts, no key material.
 */
export function hkdfDomainSelfTest() {
    const mediaKey = randomBytes(32);
    const plaintext = Buffer.from('itsuki-hkdf-domain-self-test');
    const cipherKeys = new Map();
    const results = HKDF_DOMAINS.map((domain) => {
        let baileysInfo;
        try {
            baileysInfo = hkdfInfoKey(domain.type);
        } catch {
            // The fail-closed guard rejects unmapped and
            // unencrypted types instead of fabricating an
            // info string; that is the expected preview result.
            baileysInfo = undefined;
        }
        const patched = domain.info !== undefined && baileysInfo === domain.info;
        if (domain.info === undefined) {
            return { ...domain, baileysInfo, patched: false, roundtripOk: undefined };
        }
        const keys = deriveKeys(mediaKey, domain.info);
        cipherKeys.set(domain.type, keys.cipherKey);
        const ciphertext = aesEncryptGCM(plaintext, keys.cipherKey, keys.iv, Buffer.alloc(0));
        const decrypted = aesDecryptGCM(ciphertext, keys.cipherKey, keys.iv, Buffer.alloc(0));
        return {
            ...domain,
            baileysInfo,
            patched,
            roundtripOk: decrypted.equals(plaintext),
        };
    });
    for (const result of results) {
        if (result.info === undefined) {
            result.domainSeparated = undefined;
            continue;
        }
        result.domainSeparated = [...cipherKeys.entries()]
            .filter(([type]) => type !== result.type)
            .every(([, key]) => !key.equals(cipherKeys.get(result.type)));
    }
    return results;
}
