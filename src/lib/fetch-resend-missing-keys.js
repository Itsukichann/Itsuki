/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    encodeBigEndian,
    generateSignalPubKey,
    getBinaryNodeChild,
    getBinaryNodeChildBuffer,
    getBinaryNodeChildren,
    getBinaryNodeChildUInt,
    isHostedLidUser,
    isHostedPnUser,
    isJidBot,
    isLidUser,
    isPnUser,
    jidDecode,
    jidEncode,
    jidNormalizedUser,
} from '@whiskeysockets/baileys';

/**
 * fetchResendMissingKeys: refresh stale pairwise sessions before
 * a group resend. WA Web runs it on the phash-mismatch resend
 * path (WAWebResendGroupMsg): for every participant device that
 * already has a session, it sends the session's registration id
 * in a key_fetch iq (WAWebFetchResendMissingKeyJob,
 * WASmaxPreKeysFetchMissingPreKeysRPC) and the server answers
 * with a fresh pre-key bundle for the devices whose registration
 * moved on, which WA Web then processes into new sessions.
 * Devices without a session are not part of this iq; the normal
 * send path fetches those through assertSessions.
 *
 * Baileys 7.2.4 has no key_fetch: assertSessions either trusts
 * the stored session or force-fetches every bundle. This module
 * sends the exact WA Web stanza (iq get, xmlns encrypt,
 * key_fetch > user > device > registration) and injects the
 * returned bundles through Baileys' own injectE2ESession, the
 * same primitive parseAndInjectE2ESessions uses. No pqsupport
 * flag is sent: the bot cannot decrypt PQ sessions, so it must
 * not advertise them. No context_jid either: the Smax schema
 * allows one, but WAWebFetchResendMissingKeyJob never sets it,
 * and a live group query carrying it (8 users, 13 devices, so
 * not a size problem) went unanswered until the 408 timeout.
 */

const MAX_DEVICES_PER_USER = 100;
const MAX_USERS_PER_QUERY = 100;
const QUERY_TIMEOUT_MS = 20000;

function isUserJid(jid) {
    return typeof jid === 'string'
        && (isPnUser(jid) || isHostedPnUser(jid) || isLidUser(jid) || isHostedLidUser(jid));
}

function userPart(jid) {
    return String(jid ?? '').split('@')[0].split(':')[0];
}

/**
 * Build the key_fetch iq stanza.
 *
 * @param {object} opts - Stanza options.
 * @param {string} opts.id - Iq stanza id.
 * @param {Array<{jid: string, devices: Array<{id: number, registrationId: number}>}>} opts.users - Wire users with their session-bearing devices.
 * @returns {object} Binary node ready for suki.query.
 */
export function buildKeyFetchStanza(opts) {
    return {
        tag: 'iq',
        attrs: {
            id: opts.id,
            type: 'get',
            xmlns: 'encrypt',
            to: 's.whatsapp.net',
        },
        content: [{
            tag: 'key_fetch',
            attrs: {},
            content: (opts.users ?? []).map((user) => ({
                tag: 'user',
                attrs: { jid: user.jid },
                content: user.devices.map((device) => ({
                    tag: 'device',
                    attrs: { id: String(device.id) },
                    content: [{
                        tag: 'registration',
                        attrs: {},
                        content: encodeBigEndian(device.registrationId),
                    }],
                })),
            })),
        }],
    };
}

function extractKey(node) {
    if (!node) {
        return undefined;
    }
    const publicKey = getBinaryNodeChildBuffer(node, 'value');
    const keyId = getBinaryNodeChildUInt(node, 'id', 3);
    if (!publicKey || typeof keyId !== 'number') {
        return undefined;
    }
    return {
        keyId,
        publicKey: generateSignalPubKey(publicKey),
        signature: getBinaryNodeChildBuffer(node, 'signature'),
    };
}

/**
 * Parse a key_fetch response into injectable bundles and
 * per-user/per-device errors. A device the server has nothing
 * new for comes back as an error node or not at all; both are
 * reported, never thrown, matching WA Web's handling.
 *
 * @param {object} node - Iq result node.
 * @returns {{bundles: Array<object>, errors: Array<object>}} Parsed response.
 */
export function parseKeyFetchResponse(node) {
    const bundles = [];
    const errors = [];
    const list = getBinaryNodeChild(node, 'list');
    for (const user of getBinaryNodeChildren(list, 'user')) {
        const userJid = user?.attrs?.jid;
        const decoded = typeof userJid === 'string' ? jidDecode(userJid) : undefined;
        if (!decoded?.user) {
            continue;
        }
        const userError = getBinaryNodeChild(user, 'error');
        if (userError) {
            errors.push({
                jid: userJid,
                code: Number(userError.attrs?.code) || undefined,
                text: userError.attrs?.text,
            });
            continue;
        }
        for (const device of getBinaryNodeChildren(user, 'device')) {
            const deviceId = Number(device?.attrs?.id);
            const deviceJid = jidEncode(decoded.user, decoded.server, Number.isInteger(deviceId) ? deviceId : 0);
            const deviceError = getBinaryNodeChild(device, 'error');
            if (deviceError) {
                errors.push({
                    jid: deviceJid,
                    code: Number(deviceError.attrs?.code) || undefined,
                    text: deviceError.attrs?.text,
                });
                continue;
            }
            const identity = getBinaryNodeChildBuffer(device, 'identity');
            const registrationId = getBinaryNodeChildUInt(device, 'registration', 4);
            const signedPreKey = extractKey(getBinaryNodeChild(device, 'skey'));
            if (!identity || typeof registrationId !== 'number' || !signedPreKey) {
                errors.push({ jid: deviceJid, text: 'incomplete bundle' });
                continue;
            }
            bundles.push({
                jid: deviceJid,
                session: {
                    registrationId,
                    identityKey: generateSignalPubKey(identity),
                    signedPreKey,
                    preKey: extractKey(getBinaryNodeChild(device, 'key')),
                },
            });
        }
    }
    return { bundles, errors };
}

async function wireUserJid(suki, userJid) {
    if (isLidUser(userJid) || isHostedLidUser(userJid)) {
        return userJid;
    }
    const lid = await suki.signalRepository?.lidMapping
        ?.getLIDForPN?.(userJid)
        .catch(() => null);
    return lid ?? userJid;
}

/**
 * Run one fetchResendMissingKeys pass over the given users.
 *
 * @param {object} suki - Baileys socket.
 * @param {Array<string>} userJids - Participant user JIDs (PN or LID).
 * @returns {Promise<object>} Summary counts and errors.
 */
export async function fetchResendMissingKeys(suki, userJids) {
    const summary = {
        users: 0,
        devicesChecked: 0,
        devicesWithSession: 0,
        requested: 0,
        injected: 0,
        errors: [],
    };
    const users = [...new Set((userJids ?? [])
        .filter(isUserJid)
        .filter((jid) => !isJidBot(jid))
        .map((jid) => jidNormalizedUser(jid)))];
    summary.users = users.length;
    if (users.length === 0 || typeof suki?.query !== 'function') {
        return summary;
    }
    const repository = suki.signalRepository;
    const ownDeviceJids = new Set([suki.user?.id, suki.user?.lid].filter(Boolean));

    const wireByUser = new Map();
    for (const user of users) {
        wireByUser.set(user, await wireUserJid(suki, user));
    }
    const userByPart = new Map();
    for (const user of users) {
        userByPart.set(userPart(user), user);
        userByPart.set(userPart(wireByUser.get(user)), user);
    }
    const expanded = typeof suki.getUSyncDevices === 'function'
        ? await suki.getUSyncDevices(users, true, false).catch(() => [])
        : [];
    const devicesByUser = new Map(users.map((user) => [user, new Set()]));
    for (const entry of expanded ?? []) {
        const deviceJid = entry?.jid;
        const decoded = typeof deviceJid === 'string' ? jidDecode(deviceJid) : undefined;
        const user = decoded?.user ? userByPart.get(decoded.user) : undefined;
        if (user) {
            devicesByUser.get(user).add(deviceJid);
        }
    }
    for (const user of users) {
        const decoded = jidDecode(user);
        devicesByUser.get(user).add(jidEncode(decoded.user, decoded.server, 0));
    }

    const wireUsers = [];
    for (const user of users) {
        const wire = wireByUser.get(user);
        const wireDecoded = jidDecode(wire);
        const devices = [];
        const seenDeviceIds = new Set();
        for (const deviceJid of devicesByUser.get(user)) {
            if (ownDeviceJids.has(deviceJid)) {
                continue;
            }
            const deviceId = jidDecode(deviceJid)?.device ?? 0;
            if (seenDeviceIds.has(deviceId)) {
                continue;
            }
            seenDeviceIds.add(deviceId);
            summary.devicesChecked += 1;
            const info = await repository?.getSessionInfo?.(deviceJid).catch(() => null);
            if (!info || typeof info.registrationId !== 'number') {
                continue;
            }
            summary.devicesWithSession += 1;
            if (devices.length < MAX_DEVICES_PER_USER) {
                devices.push({ id: deviceId, registrationId: info.registrationId });
            }
        }
        if (devices.length > 0) {
            wireUsers.push({
                jid: jidEncode(wireDecoded.user, wireDecoded.server, 0),
                devices,
            });
            summary.requested += devices.length;
        }
    }

    for (let start = 0; start < wireUsers.length; start += MAX_USERS_PER_QUERY) {
        const chunk = wireUsers.slice(start, start + MAX_USERS_PER_QUERY);
        let result;
        try {
            result = await suki.query(buildKeyFetchStanza({
                id: suki.generateMessageTag(),
                users: chunk,
            }), QUERY_TIMEOUT_MS);
        } catch (error) {
            summary.errors.push({
                code: error?.output?.statusCode ?? error?.statusCode,
                text: error?.message ?? String(error),
            });
            continue;
        }
        const { bundles, errors } = parseKeyFetchResponse(result);
        summary.errors.push(...errors);
        for (const bundle of bundles) {
            try {
                await repository.injectE2ESession(bundle);
                summary.injected += 1;
            } catch (error) {
                summary.errors.push({ jid: bundle.jid, text: error?.message ?? String(error) });
            }
        }
    }
    return summary;
}

/**
 * Participant user JIDs of a group, LID form preferred.
 *
 * @param {object} suki - Baileys socket.
 * @param {object} [store] - Bot store with cached group metadata.
 * @param {string} groupJid - Group JID.
 * @returns {Promise<string[]>} Participant user JIDs.
 */
export async function groupParticipantJids(suki, store, groupJid) {
    let participants = store?.getGroupMetadata?.(groupJid)?.participants;
    if (!Array.isArray(participants) && typeof suki?.groupMetadata === 'function') {
        const live = await suki.groupMetadata(groupJid).catch(() => undefined);
        participants = live?.participants;
        if (live) {
            try {
                store?.putGroupMetadata?.(live);
            } catch {
                // Caching is best-effort; the live list is usable.
            }
        }
    }
    if (!Array.isArray(participants)) {
        participants = store?.getStaleGroupMetadata?.(groupJid)?.participants;
    }
    return (participants ?? [])
        .map((participant) => participant?.lid ?? participant?.id)
        .filter(isUserJid);
}

/**
 * Deduplicated, fail-soft wrapper for the send path and the
 * owner command. Concurrent calls for the same user set share
 * one pass, like WA Web's PromiseQueueMap dedupe.
 *
 * @param {object} options
 * @param {object} options.suki - Baileys socket.
 * @param {object} [options.store] - Bot store.
 * @param {import('pino').Logger} [options.logger]
 * @param {boolean} [options.enabled] - Default true.
 * @returns {{ forUsers: Function, forGroup: Function }} Refresher handle.
 */
export function createFetchResendMissingKeys({ suki, store, logger, enabled = true }) {
    const log = logger?.child({ module: 'fetch-resend-missing-keys' });
    const inFlight = new Map();

    function forUsers(userJids, opts = {}) {
        if (!enabled) {
            return Promise.resolve(undefined);
        }
        const key = [...new Set(userJids ?? [])].sort().join(',');
        if (inFlight.has(key)) {
            return inFlight.get(key);
        }
        const pass = fetchResendMissingKeys(suki, userJids, opts)
            .then((summary) => {
                log?.info(
                    {
                        users: summary.users,
                        devicesWithSession: summary.devicesWithSession,
                        requested: summary.requested,
                        injected: summary.injected,
                        errors: summary.errors.length,
                    },
                    'fetchResendMissingKeys done',
                );
                return summary;
            })
            .finally(() => {
                inFlight.delete(key);
            });
        inFlight.set(key, pass);
        return pass;
    }

    async function forGroup(groupJid) {
        if (!enabled) {
            return undefined;
        }
        const participants = await groupParticipantJids(suki, store, groupJid);
        return forUsers(participants);
    }

    return { forUsers, forGroup };
}
