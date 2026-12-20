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
} from '@whiskeysockets/baileys';

import { getAbProp } from './abprops.js';
import { checkCurveKey } from './curve-canonical.js';

/**
 * Shared-prekey-bundle bot session probe, read-only.
 * Baileys 7.2.4 has no shared-prekey or stateless-session
 * code at all (grep sharedPrekey/statelessSession/torsion/
 * isCanonical in lib and WAProto: no hits), so this only
 * asks the server for the bundle WA Web fetches in
 * WAWebSharedPrekeyBundle: fetchPrekeys for
 * WAWebBotUtils.SHARED_PREKEY_BUNDLE_WID, which is 1@bot,
 * gated by the AB prop
 * wass_bot_single_prekey_stateless_session_web
 * (WAWebSharedPrekeyBundleGating). WA Web caches that one
 * bundle for 36 hours and encrypts to simple-signal bots
 * with a fresh outgoing session per message, oneTimeKey
 * forced null, so the signed pre-key alone carries the
 * stateless session; nothing is stored per bot.
 *
 * The fetch is the plain bundle iq Baileys' assertSessions
 * sends (iq get, xmlns encrypt, key > user), with no
 * reason and no pqsupport, matching WAWebFetchPrekeysJob's
 * default call. The answer is parsed for presence, ids,
 * sizes, canonical verdicts, and short fingerprints, then
 * discarded: no session is created, injected, or stored,
 * and no key material leaves this module. Fetching a
 * bundle may consume one one-time pre-key for 1@bot on the
 * server, the same as any session fetch.
 */

export const SHARED_PREKEY_BUNDLE_JID = '1@bot';
export const SHARED_PREKEY_AB_PROP = 'wass_bot_single_prekey_stateless_session_web';

const QUERY_TIMEOUT_MS = 20000;

function fingerprint(buffer) {
    return buffer
        ? createHash('sha256').update(buffer).digest('hex').slice(0, 16)
        : undefined;
}

function keyMeta(buffer) {
    if (!buffer) {
        return undefined;
    }
    return {
        bytes: buffer.length,
        fingerprint: fingerprint(buffer),
        canonical: checkCurveKey(buffer).canonical,
    };
}

function signedKeyMeta(node) {
    if (!node) {
        return undefined;
    }
    const value = getBinaryNodeChildBuffer(node, 'value');
    const signature = getBinaryNodeChildBuffer(node, 'signature');
    return {
        keyId: getBinaryNodeChildUInt(node, 'id', 3),
        ...keyMeta(value),
        signatureBytes: signature?.length ?? 0,
    };
}

/**
 * Build the shared-bundle fetch iq stanza.
 *
 * @param {object} opts - Stanza options.
 * @param {string} opts.id - Iq stanza id.
 * @returns {object} Binary node ready for suki.query.
 */
export function buildSharedPrekeyProbeStanza(opts) {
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
            attrs: {},
            content: [{
                tag: 'user',
                attrs: { jid: SHARED_PREKEY_BUNDLE_JID },
            }],
        }],
    };
}

/**
 * Parse a bundle-fetch response into metadata only.
 *
 * @param {object} node - Iq result node.
 * @returns {Array<object>} One entry per user node in the list.
 */
export function parseSharedPrekeyProbeResponse(node) {
    const results = [];
    const list = getBinaryNodeChild(node, 'list');
    for (const user of getBinaryNodeChildren(list, 'user')) {
        const entry = {
            jid: user?.attrs?.jid,
            error: undefined,
            registrationId: getBinaryNodeChildUInt(user, 'registration', 4),
            identity: keyMeta(getBinaryNodeChildBuffer(user, 'identity')),
            signedPreKey: signedKeyMeta(getBinaryNodeChild(user, 'skey')),
            preKey: signedKeyMeta(getBinaryNodeChild(user, 'key')),
            deviceIdentityBytes: getBinaryNodeChildBuffer(user, 'device-identity')?.length ?? 0,
            hasPqKey: Boolean(getBinaryNodeChild(user, 'pqkey')),
            childTags: (Array.isArray(user?.content) ? user.content : [])
                .map((child) => child?.tag)
                .filter(Boolean),
        };
        const error = getBinaryNodeChild(user, 'error');
        if (error) {
            entry.error = {
                code: Number(error.attrs?.code) || undefined,
                text: error.attrs?.text,
            };
        }
        results.push(entry);
    }
    return results;
}

/**
 * Probe the shared 1@bot bundle and the gating AB prop.
 *
 * @param {object} suki - Baileys socket.
 * @returns {Promise<object>} Bundle metadata plus AB prop value.
 */
export async function probeSharedPrekeyBundle(suki) {
    const result = await suki.query(buildSharedPrekeyProbeStanza({
        id: suki.generateMessageTag(),
    }), QUERY_TIMEOUT_MS);
    return {
        jid: SHARED_PREKEY_BUNDLE_JID,
        bundles: parseSharedPrekeyProbeResponse(result),
        abProp: await getAbProp(suki, SHARED_PREKEY_AB_PROP).catch(() => null),
    };
}
