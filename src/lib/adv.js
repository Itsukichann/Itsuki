/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    Curve,
    USyncQuery,
    USyncUser,
    jidNormalizedUser,
    proto,
} from '@whiskeysockets/baileys';
import { getAbProp } from './abprops.js';
import { identityKeysFor, resolveForms } from './security-code.js';
import { observeAdvExpectedTs } from './adv-expected-ts.js';

/**
 * ADV signed key-index-list verification, WA Web's
 * WAWebAdvKeyIndexSignatureVerify plus the filtering in
 * WAWebHandleAdvKeyIndexResultApi. Baileys 7.2.4 parses the
 * signed bytes out of the usync devices result and exports
 * the proto types and Curve.verify, but never verifies or
 * filters: a removed device stays trusted. The account
 * signature covers [6, 2] || details under the primary
 * device identity key; only devices whose keyIndex is in
 * validIndexes survive, device 0 always. Device records
 * are never stored or cleared; the only persistence is the
 * expectedTs anti-rollback record (adv-expected-ts.js),
 * updated from signature-valid lists when a store is given.
 */

const KEY_INDEX_LIST_PREFIX = Buffer.from([6, 2]);
const ACCOUNT_TYPES = ['E2EE', 'HOSTED', 'NON_E2EE'];

/**
 * WA Web verifySignature demands exactly 32 bytes; stored
 * identity keys carry the Signal 0x05 prefix (33 bytes) and
 * persisted creds may revive as base64 or {type,data}.
 *
 * @param {*} key - Candidate public key in any stored form.
 * @returns {Buffer | undefined} 32-byte curve key.
 */
function normalizeCurveKey(key) {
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
 * Verify and filter one usync devices result. Pure.
 *
 * @param {object} opts
 * @param {Array<{id: number, keyIndex?: number, isHosted?: boolean}>} opts.deviceList
 * @param {object} [opts.keyIndex] - {timestamp, signedKeyIndex, expectedTimestamp}.
 * @param {Buffer} [opts.primaryKey] - Known primary identity public key.
 * @returns {object} Verdict with decoded fields and device fates.
 */
export function verifyAdvDeviceList({ deviceList, keyIndex, primaryKey }) {
    const devices = deviceList ?? [];
    const signedBytes = keyIndex?.signedKeyIndex;
    if (!signedBytes?.length) {
        return {
            kind: 'omitted',
            companionWithoutSignedBytes: devices.some((device) => device.id !== 0),
            devices,
            stanzaTimestamp: keyIndex?.timestamp,
            expectedTimestamp: keyIndex?.expectedTimestamp,
        };
    }
    let signed;
    try {
        signed = proto.ADVSignedKeyIndexList.decode(Buffer.from(signedBytes));
    } catch {
        return { kind: 'undecodable', devices };
    }
    if (!signed.details?.length || !signed.accountSignature?.length) {
        return { kind: 'incomplete', devices };
    }
    const hosted = devices.some((device) => device.isHosted);
    const embeddedKey = normalizeCurveKey(signed.accountSignatureKey);
    const candidates = (hosted ? [embeddedKey] : [primaryKey].flat())
        .map(normalizeCurveKey)
        .filter(Boolean);
    const keySource = hosted
        ? 'embedded accountSignatureKey (hosted, tidak terikat primary dikenal)'
        : 'primary identity dari store';
    let signatureValid = false;
    let signatureReason;
    if (!candidates.length) {
        signatureReason = hosted
            ? 'accountSignatureKey tidak ada di proto'
            : 'primary identity belum ada di store';
    } else if (signed.accountSignature.length !== 64) {
        signatureReason = `signature ${signed.accountSignature.length} byte, harus 64`;
    } else {
        const message = Buffer.concat([KEY_INDEX_LIST_PREFIX, Buffer.from(signed.details)]);
        signatureValid = candidates.some((key) => {
            try {
                return Curve.verify(key, message, Buffer.from(signed.accountSignature));
            } catch {
                return false;
            }
        });
        if (!signatureValid) {
            signatureReason = 'signature tidak cocok';
        }
    }
    let list;
    try {
        list = proto.ADVKeyIndexList.decode(Buffer.from(signed.details));
    } catch {
        return { kind: 'undecodable-details', devices, signatureValid, signatureReason, keySource };
    }
    const timestamp = list.timestamp?.toNumber
        ? list.timestamp.toNumber()
        : Number(list.timestamp);
    const validIndexes = [...(list.validIndexes ?? [])];
    const valid = new Set(validIndexes);
    const fates = devices.map((device) => {
        if (device.id === 0) {
            return { ...device, kept: true, reason: 'primary selalu dipertahankan' };
        }
        if (device.id === 99 && !device.isHosted) {
            return { ...device, kept: false, reason: 'device 99 bukan hosted (malformed)' };
        }
        if (!Number.isInteger(device.keyIndex)) {
            return { ...device, kept: false, reason: 'key-index hilang' };
        }
        if (!valid.has(device.keyIndex)) {
            return { ...device, kept: false, reason: `keyIndex ${device.keyIndex} di luar validIndexes` };
        }
        return { ...device, kept: true, reason: 'keyIndex valid' };
    });
    if (!fates.some((device) => device.id === 0)) {
        fates.unshift({ id: 0, keyIndex: 0, kept: true, reason: 'primary selalu dipertahankan' });
    }
    return {
        kind: 'signed',
        signatureValid,
        signatureReason,
        keySource,
        hosted,
        embeddedKeyPresent: !!embeddedKey,
        embeddedKeyMatchesPrimary: !!(embeddedKey && candidates.some((key) => key.equals(embeddedKey))),
        rawId: list.rawId,
        timestamp,
        stanzaTimestamp: keyIndex?.timestamp,
        timestampMatches: keyIndex?.timestamp === timestamp,
        expectedTimestamp: keyIndex?.expectedTimestamp,
        currentIndex: list.currentIndex ?? 0,
        validIndexes,
        accountType: ACCOUNT_TYPES[list.accountType ?? 0] ?? String(list.accountType),
        fates,
    };
}

/**
 * Query one account's device list and verify it read-only.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} [targetJid] - Contact JID; omit for own account.
 * @param {object} [store] - Bot store for the expectedTs record.
 * @returns {Promise<object>} Verdict plus expiry metadata.
 */
export async function checkAdvDeviceList(suki, targetJid, store) {
    const creds = suki.authState?.creds ?? {};
    const own = !targetJid;
    let wireJid;
    let primaryKey;
    if (own) {
        wireJid = jidNormalizedUser(creds.me?.lid ?? creds.me?.id);
        const [storeKey] = await identityKeysFor(suki, [wireJid]).catch(() => []);
        primaryKey = [storeKey, creds.account?.accountSignatureKey].filter(Boolean);
    } else {
        const forms = await resolveForms(suki, targetJid);
        wireJid = forms.lid ?? forms.pn;
        [primaryKey] = await identityKeysFor(suki, [wireJid]);
        if (!primaryKey && typeof suki.assertSessions === 'function') {
            await suki.assertSessions([wireJid]).catch(() => {});
            [primaryKey] = await identityKeysFor(suki, [wireJid]);
        }
    }
    const query = new USyncQuery()
        .withContext('interactive')
        .withDeviceProtocol()
        .withUser(new USyncUser().withId(wireJid));
    const result = await suki.executeUSyncQuery(query);
    const userPart = wireJid.split('@')[0].split(':')[0];
    const entry = (result?.list ?? []).find(
        (item) => String(item?.id ?? '').split('@')[0].split(':')[0] === userPart,
    ) ?? result?.list?.[0];
    const verdict = verifyAdvDeviceList({
        deviceList: entry?.devices?.deviceList,
        keyIndex: entry?.devices?.keyIndex,
        primaryKey,
    });
    const expiryDays = Number.parseInt(
        await getAbProp(suki, 'num_days_key_index_list_expiration').catch(() => undefined),
        10,
    ) || 35;
    const beforeDays = Number.parseInt(
        await getAbProp(suki, 'num_days_before_device_expiry_check').catch(() => undefined),
        10,
    ) || 7;
    const expectedTsObservation = observeAdvExpectedTs(store, wireJid, verdict);
    return { ...verdict, own, wireJid, expiryDays, beforeDays, expectedTsObservation };
}
