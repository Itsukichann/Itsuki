/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';

import {
    getBinaryNodeChild,
    getBinaryNodeChildren,
    jidDecode,
    jidEncode,
    jidNormalizedUser,
} from '@whiskeysockets/baileys';

import { parseAeaEvidence } from './aea-observe.js';
import {
    buildKeyFetchStanza,
    parseKeyFetchResponse,
} from './fetch-resend-missing-keys.js';
import { deviceExpansion, resolveForms } from './security-code.js';

/**
 * key_fetch missing-prekeys probe, metadata only. The stanza is
 * WA Web's WASmaxOutPreKeysFetchMissingPreKeysRequest exactly
 * (iq get, xmlns encrypt, key_fetch > user > device >
 * registration; optional pqsupport and context_jid attrs are
 * never sent, matching WAWebFetchResendMissingKeyJob), already
 * built and parsed by fetch-resend-missing-keys.js for the
 * resend path. Baileys 7.2.4 has no key_fetch at all. Unlike
 * .fetchkeys this probe never injects the returned bundles:
 * no session is created, refreshed, or stored, only counts,
 * ids, fingerprints, errors, and AEA evidence presence are
 * reported. One user, one iq per call.
 *
 * Devices with an existing session are probed with that
 * session's registration id, as WA Web does: the server then
 * answers only for devices whose registration moved on. When
 * no device has a session, device 0 is probed once with
 * registration 0, a deliberate mismatch, so the server either
 * returns the current bundle or an error; both outcomes are
 * reported as-is.
 */

const QUERY_TIMEOUT_MS = 20000;

function fingerprint(buffer) {
    return buffer
        ? createHash('sha256').update(Buffer.from(buffer)).digest('hex').slice(0, 16)
        : undefined;
}

function bundleMeta(bundle) {
    const session = bundle.session ?? {};
    return {
        jid: bundle.jid,
        registrationId: session.registrationId,
        identityFingerprint: fingerprint(session.identityKey),
        signedPreKeyId: session.signedPreKey?.keyId,
        preKeyId: session.preKey?.keyId,
        hasPreKey: Boolean(session.preKey),
    };
}

function aeaPresenceByDevice(result) {
    const presence = new Map();
    const list = getBinaryNodeChild(result, 'list');
    for (const user of getBinaryNodeChildren(list, 'user')) {
        const decoded = jidDecode(user?.attrs?.jid ?? '');
        if (!decoded?.user) {
            continue;
        }
        for (const device of getBinaryNodeChildren(user, 'device')) {
            const deviceId = Number(device?.attrs?.id);
            const deviceJid = jidEncode(
                decoded.user,
                decoded.server,
                Number.isInteger(deviceId) ? deviceId : 0,
            );
            presence.set(deviceJid, parseAeaEvidence(device).kind);
        }
    }
    return presence;
}

/**
 * Probe one user with a single key_fetch iq.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} targetJid - Peer user JID, PN or LID form.
 * @returns {Promise<object>} Probe metadata; bundles are never injected.
 */
export async function probeKeyFetch(suki, targetJid) {
    const forms = await resolveForms(suki, targetJid);
    const wireJid = jidNormalizedUser(forms.lid ?? forms.pn ?? targetJid);
    const { devices: deviceJids } = await deviceExpansion(suki, wireJid);
    const repository = suki.signalRepository;
    const devices = [];
    for (const deviceJid of deviceJids) {
        const info = await repository?.getSessionInfo?.(deviceJid).catch(() => null);
        if (info && typeof info.registrationId === 'number') {
            devices.push({
                id: jidDecode(deviceJid)?.device ?? 0,
                registrationId: info.registrationId,
                fromSession: true,
            });
        }
    }
    const forcedMismatch = devices.length === 0;
    if (forcedMismatch) {
        devices.push({ id: 0, registrationId: 0, fromSession: false });
    }
    const decoded = jidDecode(wireJid);
    const stanza = buildKeyFetchStanza({
        id: suki.generateMessageTag(),
        users: [{
            jid: jidEncode(decoded.user, decoded.server, 0),
            devices: devices.map(({ id, registrationId }) => ({ id, registrationId })),
        }],
    });
    const result = await suki.query(stanza, QUERY_TIMEOUT_MS);
    const { bundles, errors } = parseKeyFetchResponse(result);
    const aeaByDevice = aeaPresenceByDevice(result);
    return {
        wireJid,
        devicesProbed: devices,
        forcedMismatch,
        bundles: bundles.map((bundle) => ({
            ...bundleMeta(bundle),
            aeaEvidence: aeaByDevice.get(bundle.jid) ?? 'absent',
        })),
        errors,
    };
}
