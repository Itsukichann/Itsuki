/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { jidNormalizedUser, proto } from '@whiskeysockets/baileys';

/**
 * Broadcast ephemeral-setting crypto, WA Web's
 * WAWebEphemeralEncodeBroadcastSetting and its decode twin.
 * Baileys 7.2.4 carries the proto types (ContextInfo field 27
 * ephemeralSharedSecret, EphemeralSetting) and the eph_setting
 * binary token, but no logic. One sender-key ciphertext serves
 * the whole list while each recipient's DM disappearing timer
 * differs, so a common 32-byte secret rides inside the message
 * and each recipient's <to> node carries an eph_setting blob:
 * HKDF-SHA256 (zero salt, info "Ephemeral <recipientLid>
 * <broadcastJid>") yields IV then AES-256 key, encrypting the
 * EphemeralSetting proto with the sender LID as AAD.
 */

const SETTING = 'dm-ephemeral-settings';

/**
 * @param {object} opts
 * @param {string} opts.broadcastJid - List JID.
 * @param {string} opts.recipientJid - Recipient user JID, LID form.
 * @param {string} opts.senderJid - Sender user JID, LID form.
 * @param {Buffer} opts.sharedSecret - 32-byte message secret.
 * @param {number} opts.duration - DM disappearing duration, seconds.
 * @param {number} opts.timestamp - Setting timestamp, unix seconds.
 * @returns {string} Base64 eph_setting attr value.
 */
export function encodeBroadcastEphemeralSetting(opts) {
    const derived = Buffer.from(hkdfSync(
        'sha256',
        Buffer.from(opts.sharedSecret),
        Buffer.alloc(32),
        Buffer.from(`Ephemeral ${jidNormalizedUser(opts.recipientJid)} ${opts.broadcastJid}`),
        44,
    ));
    const cipher = createCipheriv('aes-256-gcm', derived.subarray(12, 44), derived.subarray(0, 12));
    cipher.setAAD(Buffer.from(jidNormalizedUser(opts.senderJid)));
    const plaintext = proto.EphemeralSetting.encode({
        duration: opts.duration ?? 0,
        timestamp: opts.timestamp ?? 0,
    }).finish();
    return Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()])
        .toString('base64');
}

/**
 * @param {object} opts - Same addressing as encode, plus value.
 * @param {string} opts.value - Base64 eph_setting attr.
 * @returns {{duration: number, timestamp: number}} Decoded setting.
 */
export function decodeBroadcastEphemeralSetting(opts) {
    const derived = Buffer.from(hkdfSync(
        'sha256',
        Buffer.from(opts.sharedSecret),
        Buffer.alloc(32),
        Buffer.from(`Ephemeral ${jidNormalizedUser(opts.recipientJid)} ${opts.broadcastJid}`),
        44,
    ));
    const blob = Buffer.from(opts.value, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', derived.subarray(12, 44), derived.subarray(0, 12));
    decipher.setAAD(Buffer.from(jidNormalizedUser(opts.senderJid)));
    decipher.setAuthTag(blob.subarray(blob.length - 16));
    const plaintext = Buffer.concat([
        decipher.update(blob.subarray(0, blob.length - 16)),
        decipher.final(),
    ]);
    const setting = proto.EphemeralSetting.decode(plaintext);
    if (setting.duration == null || setting.timestamp == null) {
        throw new Error('bad broadcast ephemeral setting');
    }
    return {
        duration: Number(setting.duration),
        timestamp: Number(setting.timestamp),
    };
}

/**
 * @param {object} store - Bot store.
 * @returns {object} Observed DM settings {userJid: {duration, timestamp}}.
 */
export function readDmEphemeralSettings(store) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(SETTING) || '{}');
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

/**
 * Record one DM's disappearing setting observed from its
 * messages, the bot equivalent of WA Web's chat table.
 *
 * @param {object} store - Bot store.
 * @param {string} userJid - DM partner user JID.
 * @param {number} duration - Expiration seconds, 0 when off.
 * @param {number} timestamp - Setting timestamp, unix seconds.
 */
export function recordDmEphemeralSetting(store, userJid, duration, timestamp) {
    if (!store?.setSetting || !userJid) {
        return;
    }
    const settings = readDmEphemeralSettings(store);
    const key = jidNormalizedUser(userJid);
    const previous = settings[key];
    if (previous?.duration === duration && previous?.timestamp === timestamp) {
        return;
    }
    settings[key] = { duration, timestamp };
    store.setSetting(SETTING, JSON.stringify(settings));
}

/**
 * Build the per-recipient eph_setting map for one broadcast
 * send, or null when no recipient has disappearing messages
 * on, exactly WA Web's gating.
 *
 * @param {object} opts
 * @param {object} opts.suki - Baileys socket.
 * @param {object} opts.store - Bot store.
 * @param {string} opts.broadcastJid - List JID.
 * @param {string[]} opts.recipients - Registry recipient JIDs.
 * @returns {Promise<{sharedSecret: Buffer, map: object} | null>} Send material.
 */
export async function buildBroadcastEphemeral({ suki, store, broadcastJid, recipients }) {
    const settings = readDmEphemeralSettings(store);
    const senderLid = suki?.user?.lid ? jidNormalizedUser(suki.user.lid) : undefined;
    if (!senderLid) {
        return null;
    }
    const resolved = [];
    for (const recipient of recipients) {
        const normalized = jidNormalizedUser(recipient);
        const setting = settings[normalized]
            ?? settings[await suki.signalRepository?.lidMapping
                ?.getLIDForPN?.(normalized).catch(() => null)] ?? { duration: 0, timestamp: 0 };
        let lid = normalized.endsWith('@lid') ? normalized : undefined;
        if (!lid) {
            const mapped = await suki.signalRepository?.lidMapping
                ?.getLIDForPN?.(normalized).catch(() => null);
            lid = mapped ? jidNormalizedUser(mapped) : undefined;
        }
        resolved.push({ nodeJid: normalized, lid, setting });
    }
    if (!resolved.some((entry) => entry.setting.duration > 0)) {
        return null;
    }
    const sharedSecret = randomBytes(32);
    const map = {};
    for (const entry of resolved) {
        if (!entry.lid) {
            continue;
        }
        map[entry.nodeJid] = encodeBroadcastEphemeralSetting({
            broadcastJid,
            recipientJid: entry.lid,
            senderJid: senderLid,
            sharedSecret,
            duration: entry.setting.duration,
            timestamp: entry.setting.timestamp,
        });
    }
    const self = encodeBroadcastEphemeralSetting({
        broadcastJid,
        recipientJid: senderLid,
        senderJid: senderLid,
        sharedSecret,
        duration: 0,
        timestamp: 0,
    });
    map[senderLid] = self;
    if (suki?.user?.id) {
        map[jidNormalizedUser(suki.user.id)] = self;
    }
    return { sharedSecret, map };
}
