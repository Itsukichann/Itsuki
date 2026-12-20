/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';

import {
    getBinaryNodeChild,
    getBinaryNodeChildBuffer,
    getBinaryNodeChildren,
    getBinaryNodeChildUInt,
    isHostedLidUser,
    isHostedPnUser,
    isLidUser,
    isPnUser,
    jidDecode,
    jidEncode,
    jidNormalizedUser,
} from '@whiskeysockets/baileys';

import { getAbProp } from './abprops.js';

/**
 * PQXDH / Kyber pre-key probe, read-only. Baileys 7.2.4 has
 * no PQ code at all (no kyber/pqxdh/pqsupport anywhere in lib
 * or libsignal; only proto fields), so this only asks the
 * server whether a device's key bundle carries a Kyber
 * pre-key, exactly the way WA Web's WAWebFetchPrekeysJob does
 * when requestPqBundles is set: the bundle iq (iq get, xmlns
 * encrypt, key > user, the same shape Baileys' assertSessions
 * sends) gains pqsupport="true" on the key node and
 * reason="pq" on each user (WASmaxPreKeysFetchKeyBundlesRPC).
 * The answer's pqkey child (WASmaxInPreKeysPQKeyMixin) holds
 * id + value + signature, where value is the 1568-byte
 * ML-KEM-1024 public key and signature is 64 bytes
 * (WASignalPQTypes, WASmaxInPreKeysPQPreKeyContentsMixin).
 *
 * Nothing is uploaded and no session is created or replaced:
 * the returned bundle is parsed for presence, sizes, and a
 * short fingerprint, then discarded. Fetching a bundle does
 * consume one one-time pre-key per device on the server, the
 * same as any session fetch; devices refill their stock.
 * The account's PQ AB props are reported alongside, because
 * WAWebPQGatingUtils gates PQ on pq_keys_upload plus
 * pq_1on1_message_enabled, which explains an absent pqkey.
 */

export const KYBER_PUBLIC_KEY_BYTES = 1568;
export const KYBER_SIGNATURE_BYTES = 64;

const MAX_DEVICES = 20;
const QUERY_TIMEOUT_MS = 20000;
const PQ_AB_PROPS = [
    'pq_keys_upload',
    'pq_1on1_message_enabled',
    'pq_1on1_messaging_killswitch',
];

function isUserJid(jid) {
    return typeof jid === 'string'
        && (isPnUser(jid) || isHostedPnUser(jid) || isLidUser(jid) || isHostedLidUser(jid));
}

function userPart(jid) {
    return jidDecode(jid)?.user;
}

/**
 * Build the PQ bundle-fetch iq stanza.
 *
 * @param {object} opts - Stanza options.
 * @param {string} opts.id - Iq stanza id.
 * @param {string[]} opts.deviceJids - Device JIDs to fetch bundles for.
 * @returns {object} Binary node ready for suki.query.
 */
export function buildPqProbeStanza(opts) {
    return {
        tag: 'iq',
        attrs: {
            id: opts.id,
            type: 'get',
            xmlns: 'encrypt',
            to: 's.whatsapp.net',
        },
        content: [{
            tag: 'key',
            attrs: { pqsupport: 'true' },
            content: (opts.deviceJids ?? []).map((jid) => ({
                tag: 'user',
                attrs: { jid, reason: 'pq' },
            })),
        }],
    };
}

function pqTagsOf(node, found = []) {
    for (const child of Array.isArray(node?.content) ? node.content : []) {
        if (/pq|kyber/i.test(child?.tag ?? '')) {
            found.push(child.tag);
        }
        pqTagsOf(child, found);
    }
    return found;
}

/**
 * Parse a bundle-fetch response into per-device PQ verdicts.
 * Only presence, ids, sizes, and a short public-key
 * fingerprint are kept; key material is discarded.
 *
 * @param {object} node - Iq result node.
 * @returns {Array<object>} One entry per user node in the list.
 */
export function parsePqProbeResponse(node) {
    const results = [];
    const list = getBinaryNodeChild(node, 'list');
    for (const user of getBinaryNodeChildren(list, 'user')) {
        const jid = user?.attrs?.jid;
        const decoded = typeof jid === 'string' ? jidDecode(jid) : undefined;
        if (!decoded?.user) {
            continue;
        }
        const entry = {
            jid,
            device: decoded.device ?? 0,
            error: undefined,
            hasIdentity: Boolean(getBinaryNodeChildBuffer(user, 'identity')),
            hasSignedPreKey: Boolean(getBinaryNodeChild(user, 'skey')),
            hasPreKey: Boolean(getBinaryNodeChild(user, 'key')),
            pq: undefined,
            pqTags: [...new Set(pqTagsOf(user))],
        };
        const error = getBinaryNodeChild(user, 'error');
        if (error) {
            entry.error = {
                code: Number(error.attrs?.code) || undefined,
                text: error.attrs?.text,
            };
            results.push(entry);
            continue;
        }
        const pqkey = getBinaryNodeChild(user, 'pqkey');
        if (pqkey) {
            const value = getBinaryNodeChildBuffer(pqkey, 'value');
            const signature = getBinaryNodeChildBuffer(pqkey, 'signature');
            entry.pq = {
                keyId: getBinaryNodeChildUInt(pqkey, 'id', 3),
                publicKeyBytes: value?.length ?? 0,
                signatureBytes: signature?.length ?? 0,
                validShape: value?.length === KYBER_PUBLIC_KEY_BYTES
                    && signature?.length === KYBER_SIGNATURE_BYTES,
                fingerprint: value
                    ? createHash('sha256').update(value).digest('hex').slice(0, 16)
                    : undefined,
            };
        }
        results.push(entry);
    }
    return results;
}

async function wireUserJid(suki, userJid) {
    if (isLidUser(userJid) || isHostedLidUser(userJid)) {
        return userJid;
    }
    const lid = await suki.signalRepository?.lidMapping
        ?.getLIDForPN?.(userJid)
        .catch(() => null);
    return lid ? jidNormalizedUser(lid) : userJid;
}

async function deviceJids(suki, wireJid, includeOwnDevice) {
    const expanded = typeof suki.getUSyncDevices === 'function'
        ? await suki.getUSyncDevices([wireJid], true, false).catch(() => [])
        : [];
    const devices = new Map();
    for (const entry of expanded ?? []) {
        const decoded = typeof entry?.jid === 'string' ? jidDecode(entry.jid) : undefined;
        if (decoded?.user === userPart(wireJid)) {
            devices.set(decoded.device ?? 0, entry.jid);
        }
    }
    const decoded = jidDecode(wireJid);
    if (!devices.has(0)) {
        devices.set(0, jidEncode(decoded.user, decoded.server, 0));
    }
    if (includeOwnDevice) {
        for (const own of [suki.user?.lid, suki.user?.id]) {
            const ownDecoded = typeof own === 'string' ? jidDecode(own) : undefined;
            if (ownDecoded?.user === userPart(wireJid) && !devices.has(ownDecoded.device ?? 0)) {
                devices.set(ownDecoded.device ?? 0, own);
            }
        }
    }
    return [...devices.values()].slice(0, MAX_DEVICES);
}

/**
 * Probe one account's device bundles for Kyber pre-keys.
 * Without a target, the bot's own account is probed,
 * including this companion device.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} [targetJid] - Peer user JID, PN or LID form.
 * @returns {Promise<object>} Per-device verdicts plus PQ AB props.
 */
export async function probePqBundles(suki, targetJid) {
    const creds = suki.authState?.creds ?? {};
    const mePn = creds.me?.id ? jidNormalizedUser(creds.me.id) : undefined;
    const meLid = creds.me?.lid ? jidNormalizedUser(creds.me.lid) : undefined;
    const ownAccount = !targetJid
        || [mePn, meLid].includes(jidNormalizedUser(targetJid));
    const target = targetJid ?? meLid ?? mePn;
    if (!target || !isUserJid(target)) {
        throw new Error('target bukan user WhatsApp');
    }
    const wire = await wireUserJid(suki, jidNormalizedUser(target));
    const devices = await deviceJids(suki, wire, ownAccount);
    const result = await suki.query(buildPqProbeStanza({
        id: suki.generateMessageTag(),
        deviceJids: devices,
    }), QUERY_TIMEOUT_MS);
    const abProps = {};
    for (const name of PQ_AB_PROPS) {
        abProps[name] = await getAbProp(suki, name).catch(() => null);
    }
    return {
        ownAccount,
        devicesRequested: devices.length,
        devices: parsePqProbeResponse(result),
        abProps,
    };
}
