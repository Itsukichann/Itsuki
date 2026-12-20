/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';

import {
    generateSignalPubKey,
    isHostedLidUser,
    isHostedPnUser,
    isLidUser,
    isPnUser,
    jidDecode,
    jidEncode,
    jidNormalizedUser,
} from '@whiskeysockets/baileys';

/**
 * Security code (safety number) generation. Baileys 7.2.4 has
 * no fingerprint API, so this follows WA Web's
 * WAWebIdentityVerificationApi exactly: for each side, the
 * identity keys of every device (sorted bytewise, concatenated)
 * are hashed with the side's identifier — version bytes 0,0,
 * then the key bytes, then the identifier, then 5200 rounds of
 * SHA-512(previous hash + key bytes) — and the first 30 bytes
 * become six 5-digit groups. The two halves are sorted and
 * joined into the 60-digit code. The V3 identifier is the
 * truncated phone number (country code + last digits, WA Web's
 * regex); the V4 identifier is the full LID user part. The
 * local side appends this device's own identity public key to
 * its device list, as WA Web does. Only the resulting digits
 * and device counts leave this module, never key material.
 */

const ITERATIONS = 5200;
const PN_IDENTIFIER_REGEX = /^([17]|2[07]|3[0123469]|4[013456789]|5[12345678]|6[0123456]|8[1246]|9[0123458]|\d{3})\d*?(\d{4,6})$/;

function isUserJid(jid) {
    return typeof jid === 'string'
        && (isPnUser(jid) || isHostedPnUser(jid) || isLidUser(jid) || isHostedLidUser(jid));
}

function userPart(jid) {
    return jidDecode(jid)?.user;
}

/**
 * WA Web's truncated phone-number identifier bytes.
 *
 * @param {string} pnJid - Phone-number JID.
 * @returns {Buffer} Identifier bytes.
 */
export function pnIdentifier(pnJid) {
    const user = userPart(pnJid) ?? '';
    const match = PN_IDENTIFIER_REGEX.exec(user);
    return Buffer.from(match ? match[1] + match[2] : user);
}

/**
 * Sorted, concatenated identity keys for one side.
 *
 * @param {Array<Buffer | Uint8Array>} keys - Identity public keys, 32 or 33 bytes.
 * @returns {Buffer} Key bytes in WA Web order.
 */
export function identityKeysBinary(keys) {
    const normalized = keys.map((key) => Buffer.from(generateSignalPubKey(Buffer.from(key))));
    normalized.sort(Buffer.compare);
    return Buffer.concat(normalized);
}

/**
 * One 30-digit half of a security code.
 *
 * @param {Buffer} identifier - Side identifier bytes.
 * @param {Buffer} keysBinary - Sorted identity key bytes.
 * @returns {string} Thirty digits.
 */
export function fingerprintHalf(identifier, keysBinary) {
    let hash = Buffer.concat([Buffer.from([0, 0]), keysBinary, identifier]);
    for (let round = 0; round < ITERATIONS; round += 1) {
        hash = createHash('sha512').update(hash).update(keysBinary).digest();
    }
    const groups = [];
    for (let offset = 0; offset < 30; offset += 5) {
        const chunk = hash.readUInt32BE(offset) * 256 + hash[offset + 4];
        groups.push(String(chunk % 100000).padStart(5, '0'));
    }
    return groups.join('');
}

/**
 * Full 60-digit security code from both sides' identifiers and keys.
 *
 * @param {object} sides - Both sides.
 * @param {Buffer} sides.localIdentifier - Own identifier bytes.
 * @param {Buffer} sides.localKeys - Own sorted identity key bytes.
 * @param {Buffer} sides.remoteIdentifier - Peer identifier bytes.
 * @param {Buffer} sides.remoteKeys - Peer sorted identity key bytes.
 * @returns {string} Sixty digits.
 */
export function securityCodeDigits({ localIdentifier, localKeys, remoteIdentifier, remoteKeys }) {
    const halves = [
        fingerprintHalf(localIdentifier, localKeys),
        fingerprintHalf(remoteIdentifier, remoteKeys),
    ];
    return halves.sort().join('');
}

/**
 * Group a 60-digit code for display, five digits at a time.
 *
 * @param {string} digits - Sixty digits.
 * @returns {string} Grouped code.
 */
export function formatSecurityCode(digits) {
    return String(digits).replace(/(\d{5})(?=\d)/g, '$1 ');
}

function identityStoreId(deviceJid) {
    const decoded = jidDecode(deviceJid);
    if (!decoded?.user) {
        return undefined;
    }
    const name = decoded.domainType ? `${decoded.user}_${decoded.domainType}` : decoded.user;
    return `${name}.${decoded.device ?? 0}`;
}

export async function resolveForms(suki, jid) {
    const normalized = jidNormalizedUser(jid);
    const mapping = suki.signalRepository?.lidMapping;
    if (isLidUser(normalized) || isHostedLidUser(normalized)) {
        const pn = await mapping?.getPNForLID?.(normalized).catch(() => null);
        return { lid: normalized, pn: pn ? jidNormalizedUser(pn) : undefined };
    }
    const lid = await mapping?.getLIDForPN?.(normalized).catch(() => null);
    return { pn: normalized, lid: lid ? jidNormalizedUser(lid) : undefined };
}

export async function deviceExpansion(suki, userJid) {
    const expanded = typeof suki.getUSyncDevices === 'function'
        ? await suki.getUSyncDevices([userJid], true, false).catch(() => [])
        : [];
    const devices = new Map();
    let timestamp;
    for (const entry of expanded ?? []) {
        const decoded = typeof entry?.jid === 'string' ? jidDecode(entry.jid) : undefined;
        if (decoded?.user === userPart(userJid)) {
            devices.set(decoded.device ?? 0, entry.jid);
            if (Number.isSafeInteger(entry.deviceListTimestamp) && entry.deviceListTimestamp > 0) {
                timestamp = entry.deviceListTimestamp;
            }
        }
    }
    const decoded = jidDecode(userJid);
    if (!devices.has(0)) {
        devices.set(0, jidEncode(decoded.user, decoded.server, 0));
    }
    return { devices: [...devices.values()], timestamp };
}

export async function deviceJids(suki, userJid) {
    return (await deviceExpansion(suki, userJid)).devices;
}

export async function identityKeysFor(suki, devices) {
    const ids = devices.map(identityStoreId).filter(Boolean);
    const stored = await suki.authState.keys.get('identity-key', ids).catch(() => ({}));
    return ids.map((id) => stored?.[id]);
}

/**
 * Compute the security code between the bot account and a peer.
 * Sessions are asserted first so every device identity is in
 * the store, mirroring WA Web's ensureE2ESessions step.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} targetJid - Peer user JID, PN or LID form.
 * @returns {Promise<{v3?: string, v4?: string, localDevices: number, remoteDevices: number}>} Codes and device counts.
 */
export async function computeSecurityCode(suki, targetJid) {
    if (!isUserJid(targetJid)) {
        throw new Error('target bukan user WhatsApp');
    }
    const creds = suki.authState?.creds ?? {};
    const mePn = creds.me?.id ? jidNormalizedUser(creds.me.id) : undefined;
    const meLid = creds.me?.lid ? jidNormalizedUser(creds.me.lid) : undefined;
    const ownPublic = creds.signedIdentityKey?.public;
    if (!mePn || !ownPublic) {
        throw new Error('identitas bot belum diketahui');
    }
    const remote = await resolveForms(suki, targetJid);
    const remoteWire = remote.lid ?? remote.pn;
    const localWire = meLid ?? mePn;
    const [remoteDevices, localDevices] = await Promise.all([
        deviceJids(suki, remoteWire),
        deviceJids(suki, localWire),
    ]);
    const ownDeviceJids = new Set([suki.user?.id, suki.user?.lid].filter(Boolean));
    const sessionTargets = [...remoteDevices, ...localDevices]
        .filter((jid) => !ownDeviceJids.has(jid));
    if (sessionTargets.length > 0 && typeof suki.assertSessions === 'function') {
        await suki.assertSessions(sessionTargets).catch(() => false);
    }
    const [remoteKeys, localStoredKeys] = await Promise.all([
        identityKeysFor(suki, remoteDevices),
        identityKeysFor(suki, localDevices),
    ]);
    if (remoteKeys.filter(Boolean).length === 0) {
        throw new Error('identity key kontak belum ada di store; kirim pesan dulu ke kontak itu, lalu coba lagi');
    }
    const localKeys = identityKeysBinary([...localStoredKeys.filter(Boolean), ownPublic]);
    const remoteBinary = identityKeysBinary(remoteKeys.filter(Boolean));
    const result = {
        localDevices: localDevices.length,
        remoteDevices: remoteDevices.length,
    };
    if (remote.pn) {
        result.v3 = securityCodeDigits({
            localIdentifier: pnIdentifier(mePn),
            localKeys,
            remoteIdentifier: pnIdentifier(remote.pn),
            remoteKeys: remoteBinary,
        });
    }
    if (meLid && remote.lid) {
        result.v4 = securityCodeDigits({
            localIdentifier: Buffer.from(userPart(meLid)),
            localKeys,
            remoteIdentifier: Buffer.from(userPart(remote.lid)),
            remoteKeys: remoteBinary,
        });
    }
    return result;
}
