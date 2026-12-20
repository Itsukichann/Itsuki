/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { pbkdf2, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import {
    decodeSyncdMutations,
    extractSyncdPatches,
    newLTHashState,
} from '@whiskeysockets/baileys';

const deriveBits = promisify(pbkdf2);

/**
 * Chat-lock secret code, WA Web's WAWebChatLockSettingsSync
 * plus WAWebChatLockCrypto. Baileys 7.2.4 carries the proto
 * types and decrypts the record during app-state sync, but
 * has no chatLockSettings branch, so it is silently dropped.
 * The record lives in syncd regular_low as
 * value.chatLockSettings {hideLockedChats, secretCode}; the
 * secret is a UserPassword whose PBKDF2-HMAC-SHA512
 * iterations and salt travel in transformerArg, written by
 * the phone. Here the collection snapshot is fetched and
 * decrypted capture-only with Baileys' own syncd decryptor:
 * nothing is applied, no version or LT-hash state is saved,
 * and the hash never leaves this module.
 */

const MAX_ITERATIONS = 10000000;
let cached;
let cachedAt = 0;

/**
 * WA Web's code-byte transform, including the UTF8_BROKEN
 * expansion, without which non-ASCII codes fail.
 *
 * @param {string} code - Typed secret code.
 * @param {number} encoding - UserPassword encoding enum.
 * @returns {Buffer} Bytes fed to PBKDF2.
 */
export function secretCodeBytes(code, encoding) {
    const utf8 = Buffer.from(code, 'utf8');
    if (encoding !== 1) {
        return utf8;
    }
    const text = [...utf8]
        .map((byte) => String.fromCharCode(((byte < 128 ? 0 : 255) << 8) | byte))
        .join('');
    return Buffer.from(text, 'utf8');
}

/**
 * Parse and validate a ChatLockSettings value the way WA Web
 * does. Returns metadata plus the secret material, which
 * callers must never log or persist.
 *
 * @param {object} settings - Decoded chatLockSettings.
 * @returns {object} {hideLockedChats, secret?} or {malformed}.
 */
export function parseChatLockSettings(settings) {
    if (!settings || settings.hideLockedChats == null) {
        return { malformed: 'hideLockedChats hilang' };
    }
    const result = { hideLockedChats: !!settings.hideLockedChats };
    const secret = settings.secretCode;
    if (!secret) {
        return result;
    }
    if (secret.transformer !== 1) {
        return { malformed: `transformer ${secret.transformer} bukan PBKDF2-HMAC-SHA512` };
    }
    const args = new Map((secret.transformerArg ?? []).map((arg) => [arg.key, arg.value]));
    const iterations = args.get('iterations')?.asUnsignedInteger;
    const salt = args.get('salt')?.asBlob;
    const data = secret.transformedData;
    if (!iterations || !salt?.length || !data?.length) {
        return { malformed: 'iterations/salt/transformedData hilang' };
    }
    if (iterations > MAX_ITERATIONS || salt.length > 1024 || data.length > 1024) {
        return { malformed: 'parameter secret di luar batas wajar' };
    }
    result.secret = {
        encoding: secret.encoding ?? 0,
        iterations,
        salt: Buffer.from(salt),
        data: Buffer.from(data),
    };
    return result;
}

/**
 * @param {object} secret - Parsed secret material.
 * @param {string} code - Typed secret code.
 * @returns {Promise<boolean>} True when the code matches.
 */
export async function validateSecretCode(secret, code) {
    const derived = await deriveBits(
        secretCodeBytes(code, secret.encoding),
        secret.salt,
        secret.iterations,
        secret.data.length,
        'sha512',
    );
    return derived.length === secret.data.length
        && timingSafeEqual(derived, secret.data);
}

/**
 * Fetch the regular_low snapshot and capture only the
 * setting_chatLock record. Nothing is applied.
 *
 * @param {object} suki - Baileys socket.
 * @returns {Promise<object>} Parsed settings, or {absent: true}.
 */
export async function fetchChatLockSettings(suki) {
    if (cached && Date.now() - cachedAt < 5 * 60 * 1000) {
        return cached;
    }
    const reply = await suki.query({
        tag: 'iq',
        attrs: { to: 's.whatsapp.net', xmlns: 'w:sync:app:state', type: 'set' },
        content: [{
            tag: 'sync',
            attrs: {},
            content: [{
                tag: 'collection',
                attrs: { name: 'regular_low', version: '0', return_snapshot: 'true' },
            }],
        }],
    });
    let host;
    try {
        host = typeof suki.getMediaHost === 'function' ? suki.getMediaHost() : undefined;
    } catch {
        host = undefined;
    }
    const pages = await extractSyncdPatches(reply, {}, host);
    const page = pages?.regular_low;
    if (!page) {
        return { absent: true };
    }
    let found;
    const onMutation = ({ syncAction, index }) => {
        if (index?.[0] !== 'setting_chatLock') {
            return;
        }
        const timestamp = Number(syncAction?.value?.timestamp ?? 0);
        if (!found || timestamp >= found.timestamp) {
            found = { timestamp, settings: syncAction?.value?.chatLockSettings };
        }
    };
    const getKey = async (id) => {
        const keys = await suki.authState.keys.get('app-state-sync-key', [id]);
        return keys?.[id];
    };
    const records = [
        ...(page.snapshot?.records ?? []),
        ...(page.patches ?? []).flatMap((patch) => patch.mutations ?? []),
    ];
    if (records.length) {
        await decodeSyncdMutations(records, newLTHashState(), getKey, onMutation, true);
    }
    const result = found?.settings ? parseChatLockSettings(found.settings) : { absent: true };
    cached = result;
    cachedAt = Date.now();
    return result;
}
