/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';

import { generateSignalPubKey, jidDecode, jidNormalizedUser } from '@whiskeysockets/baileys';

import { deviceExpansion, identityKeysFor, resolveForms } from './security-code.js';

/**
 * ICDC device-list metadata, WA Web's WAWebIdentityIcdcApi plus
 * WAWebICDCMetaApi. Baileys 7.2.4 never populates
 * deviceListMetadata. The key hash is SHA-256 over every device
 * identity key of the account (curve public keys, sorted
 * bytewise, concatenated), truncated to md_icdc_hash_length
 * bytes with a floor of 8; live hashes in the store are 12
 * bytes. The timestamp is the ADV device-list record time
 * (key-index-list ts from USync), not the send time. WA Web
 * populates it per fanout copy, so it appears in DMs and not
 * in group sender-key messages. The hash is only set for a
 * multi-device account; the timestamp is set for multi-device
 * accounts or while the record is under 720 hours old. The
 * relay patch in scripts/patch-baileys-viewonce.js attaches
 * it with deviceListMetadataVersion 2. These helpers compute
 * the same values for display.
 */

export const ICDC_HASH_LENGTH = 12;

/**
 * Truncated identity hash for one account's device keys.
 *
 * @param {Array<Buffer | Uint8Array>} keys - Device identity public keys.
 * @param {number} [length] - Hash length in bytes, floor 8.
 * @returns {Buffer | undefined} Hash bytes.
 */
export function identityHash(keys, length = ICDC_HASH_LENGTH) {
    const normalized = (keys ?? [])
        .filter(Boolean)
        .map((key) => Buffer.from(generateSignalPubKey(Buffer.from(key))));
    if (normalized.length === 0) {
        return undefined;
    }
    normalized.sort(Buffer.compare);
    return createHash('sha256')
        .update(Buffer.concat(normalized))
        .digest()
        .subarray(0, Math.max(length, 8));
}

const ICDC_TIMESTAMP_MAX_AGE_SECONDS = 720 * 60 * 60;

async function accountHash(suki, userJid, extraKey) {
    const { devices, timestamp } = await deviceExpansion(suki, userJid);
    const keys = await identityKeysFor(suki, devices);
    const all = extraKey ? [...keys, extraKey] : keys;
    const multiDevice = devices.length > 1;
    const freshTimestamp = Number.isSafeInteger(timestamp)
        && Math.floor(Date.now() / 1000) - timestamp < ICDC_TIMESTAMP_MAX_AGE_SECONDS;
    return {
        hash: multiDevice ? identityHash(all) : undefined,
        timestamp: multiDevice || freshTimestamp ? timestamp : undefined,
        devices: devices.length,
        keys: all.filter(Boolean).length,
    };
}

/**
 * Sender and recipient ICDC hashes for a DM with a contact.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} [targetJid] - Peer user JID; omit for sender only.
 * @returns {Promise<object>} Hashes as base64 plus device counts.
 */
export async function computeIcdc(suki, targetJid) {
    const creds = suki.authState?.creds ?? {};
    const mePn = creds.me?.id ? jidNormalizedUser(creds.me.id) : undefined;
    const meLid = creds.me?.lid ? jidNormalizedUser(creds.me.lid) : undefined;
    if (!mePn) {
        throw new Error('identitas bot belum diketahui');
    }
    const sender = await accountHash(suki, meLid ?? mePn, creds.signedIdentityKey?.public);
    const result = {
        senderHash: sender.hash?.toString('base64'),
        senderTimestamp: sender.timestamp,
        senderDevices: sender.devices,
        senderKeys: sender.keys,
    };
    if (targetJid) {
        const forms = await resolveForms(suki, targetJid);
        const recipient = await accountHash(suki, forms.lid ?? forms.pn);
        result.recipientHash = recipient.hash?.toString('base64');
        result.recipientTimestamp = recipient.timestamp;
        result.recipientDevices = recipient.devices;
        result.recipientKeys = recipient.keys;
        result.recipientDevice = jidDecode(forms.lid ?? forms.pn)?.device ?? 0;
    }
    return result;
}
