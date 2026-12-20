/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { jidDecode } from '@whiskeysockets/baileys';

/**
 * Retry receipt observation: unknown-device validation and
 * reason codes. WA Web drops an incoming retry whose requester
 * device is absent from the device list before any key-bundle
 * processing (WAWebHandleRetryRequest), and produces reason 11
 * (UnknownCompanionNoPrekey) for unknown-device decrypt
 * failures. Baileys 7.2.4 has the enum and sends reasons
 * 1/2/4/6/7, but its retry gate is user-level only, so an
 * unknown companion device of an allowed user still gets a
 * session created and a resend.
 *
 * This classifies stored raw retry receipts and, for incoming
 * ones, checks the requester device against the stored
 * device-list record. Observe only: nothing is blocked and no
 * session is touched, because a no-record result (LID
 * addressing, list never fetched) would false-positive an
 * enforcement gate.
 */

export const RETRY_REASONS = {
    0: 'UnknownError',
    1: 'SignalError',
    2: 'DecryptionError',
    3: 'SenderKeyError',
    4: 'BadMac',
    5: 'SessionError',
    6: 'FutureMessage',
    7: 'InvalidMessage',
    8: 'MissingSenderKey',
    9: 'BadSignature',
    10: 'BadBroadcastEphemeralSetting',
    11: 'UnknownCompanionNoPrekey',
    12: 'AdvFailure',
    13: 'StatusRevokeDelay',
};

function children(node) {
    return Array.isArray(node?.content) ? node.content : [];
}

function findChild(node, tag) {
    return children(node).find((entry) => entry?.tag === tag);
}

/**
 * Classify one raw stanza as a retry receipt, if it is one.
 *
 * @param {object} row - Raw stanza row from the store.
 * @returns {object | undefined} Classification metadata.
 */
export function classifyRetryStanza(row) {
    const node = row?.node ?? row;
    if (node?.tag !== 'receipt' || node.attrs?.type !== 'retry') {
        return undefined;
    }
    const retry = findChild(node, 'retry');
    const requester = node.attrs?.participant ?? node.attrs?.from;
    const decoded = requester ? jidDecode(requester) : undefined;
    const error = retry?.attrs?.error !== undefined ? Number(retry.attrs.error) : undefined;
    return {
        at: row.timestamp,
        direction: row.attrs?._direction ?? node.attrs?._direction ?? 'in',
        chat: node.attrs?.from,
        requester,
        device: decoded?.device ?? 0,
        count: retry?.attrs?.count !== undefined ? Number(retry.attrs.count) : undefined,
        error,
        errorName: error !== undefined ? (RETRY_REASONS[error] ?? `reason-${error}`) : undefined,
        hasKeys: !!findChild(node, 'keys'),
        hasRegistration: !!findChild(node, 'registration'),
        offline: node.attrs?.offline !== undefined,
    };
}

/**
 * Scan raw stanzas for retry receipts.
 *
 * @param {object[]} stanzas - Raw stanza rows from the store.
 * @returns {object[]} Classifications, newest first.
 */
export function scanRetryStanzas(stanzas) {
    return (stanzas ?? []).map(classifyRetryStanza).filter(Boolean);
}

/**
 * Check a requester device against its stored device-list.
 *
 * @param {object} keys - Signal key store from the auth state.
 * @param {string} requester - Requester JID with device.
 * @param {string} [alternate] - PN/LID alternate user JID.
 * @returns {Promise<string>} known, unknown-device, or no-record.
 */
export async function deviceListVerdict(keys, requester, alternate) {
    const decoded = requester ? jidDecode(requester) : undefined;
    if (!decoded?.user || typeof keys?.get !== 'function') {
        return 'no-record';
    }
    const device = decoded.device ?? 0;
    if (device === 0) {
        return 'known';
    }
    const users = [decoded.user];
    const alt = alternate ? jidDecode(alternate) : undefined;
    if (alt?.user && alt.user !== decoded.user) {
        users.push(alt.user);
    }
    const stored = await keys.get('device-list', users).catch(() => ({}));
    let sawRecord = false;
    for (const user of users) {
        const record = stored?.[user];
        const devices = record?.devices ?? record?.validIndexes;
        if (!Array.isArray(devices)) {
            continue;
        }
        sawRecord = true;
        const ids = devices.map((entry) => (typeof entry === 'number' ? entry : entry?.id ?? entry?.device));
        if (ids.includes(device)) {
            return 'known';
        }
    }
    return sawRecord ? 'unknown-device' : 'no-record';
}
