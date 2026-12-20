/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Trusted-contact (TC) token bucket math and group
 * permission-token map. WA Web's WAWebTrustedContactsUtils
 * reads four AB props (tctoken_duration,
 * tctoken_duration_sender, tctoken_num_buckets,
 * tctoken_num_buckets_sender): a receiver token expires
 * when its timestamp falls before the start of the oldest
 * of the last numBuckets buckets of duration seconds
 * (duration capped at 15552000s), and a sender token is due
 * again once the current sender bucket passes the bucket of
 * the last send. WAWebGroupsPrivacyTokenUtils builds the
 * group permission map as jid -> {anyElementValue: token}
 * for unexpired stored tokens, null otherwise. Baileys
 * 7.2.4 stores tokens under the tctoken key type and
 * exports readTcToken/issueTcTokenIfNeeded, but its expiry
 * is hardcoded (604800s x 4 buckets, not AB-driven) and it
 * has no permission-map builder, so only that gap is built
 * here, falling back to the Baileys constants when an AB
 * prop is absent or invalid. Token bytes are never logged
 * or returned in summaries; the map itself is for protocol
 * use by a caller that needs it.
 */

import { getAbProp } from './abprops.js';

const MAX_DURATION_SECONDS = 15552000;
const FALLBACK_DURATION_SECONDS = 604800;
const FALLBACK_NUM_BUCKETS = 4;
export const TC_TOKEN_AB_PROPS = [
    'tctoken_duration',
    'tctoken_duration_sender',
    'tctoken_num_buckets',
    'tctoken_num_buckets_sender',
];

function positiveInt(value) {
    const parsed = Number.parseInt(value, 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * Normalize raw AB values into bucket parameters.
 *
 * @param {object} [props] - Raw AB values by config name.
 * @returns {object} Receiver/sender duration and bucket counts, with sources.
 */
export function tcBucketParams(props = {}) {
    const receiverDuration = positiveInt(props.tctoken_duration);
    const senderDuration = positiveInt(props.tctoken_duration_sender);
    const receiverBuckets = positiveInt(props.tctoken_num_buckets);
    const senderBuckets = positiveInt(props.tctoken_num_buckets_sender);
    return {
        receiver: {
            duration: Math.min(receiverDuration ?? FALLBACK_DURATION_SECONDS, MAX_DURATION_SECONDS),
            numBuckets: receiverBuckets ?? FALLBACK_NUM_BUCKETS,
            fromAb: receiverDuration !== undefined && receiverBuckets !== undefined,
        },
        sender: {
            duration: Math.min(senderDuration ?? FALLBACK_DURATION_SECONDS, MAX_DURATION_SECONDS),
            rawDuration: senderDuration ?? FALLBACK_DURATION_SECONDS,
            numBuckets: senderBuckets ?? FALLBACK_NUM_BUCKETS,
            fromAb: senderDuration !== undefined && senderBuckets !== undefined,
        },
    };
}

/**
 * Oldest still-valid receiver timestamp, WA Web's
 * tokenExpirationCutoff.
 *
 * @param {object} params - From tcBucketParams.
 * @param {number} [nowSeconds] - Unix seconds.
 * @param {string} [mode] - 'receiver' (default) or 'sender'.
 * @returns {number} Cutoff unix seconds; older tokens expired.
 */
export function tcTokenCutoff(params, nowSeconds = Math.floor(Date.now() / 1000), mode = 'receiver') {
    const { duration, numBuckets } = params[mode];
    const currentBucket = Math.floor(nowSeconds / duration);
    return (currentBucket - (numBuckets - 1)) * duration;
}

/**
 * @param {number} timestamp - Token timestamp, unix seconds.
 * @param {object} params - From tcBucketParams.
 * @param {number} [nowSeconds] - Unix seconds.
 * @param {string} [mode] - 'receiver' (default) or 'sender'.
 * @returns {boolean} True when expired or timestamp missing.
 */
export function isTcTokenExpiredAt(timestamp, params, nowSeconds, mode = 'receiver') {
    const ts = Number(timestamp);
    if (!Number.isFinite(ts) || ts <= 0) {
        return true;
    }
    return ts < tcTokenCutoff(params, nowSeconds, mode);
}

/**
 * WA Web shouldSendNewToken: due when never sent or the
 * current sender bucket is past the last-send bucket. WA
 * Web compares with the raw (uncapped) sender duration.
 *
 * @param {number | undefined} senderTimestamp - Last issue time.
 * @param {object} params - From tcBucketParams.
 * @param {number} [nowSeconds] - Unix seconds.
 * @returns {boolean} True when a fresh token should be issued.
 */
export function shouldSendNewTcTokenAt(senderTimestamp, params, nowSeconds = Math.floor(Date.now() / 1000)) {
    const ts = Number(senderTimestamp);
    if (!Number.isFinite(ts) || ts <= 0) {
        return true;
    }
    const duration = params.sender.rawDuration;
    return Math.floor(nowSeconds / duration) > Math.floor(ts / duration);
}

function tokenBytes(entry) {
    const token = entry?.token;
    if (!token) {
        return undefined;
    }
    if (token instanceof Uint8Array) {
        return token.length ? new Uint8Array(token) : undefined;
    }
    if (typeof token === 'string') {
        const bytes = Buffer.from(token, 'base64');
        return bytes.length ? new Uint8Array(bytes) : undefined;
    }
    if (Array.isArray(token.data)) {
        return token.data.length ? new Uint8Array(token.data) : undefined;
    }
    return undefined;
}

/**
 * Group permission-token map, WA Web's getPermissionTokenMap:
 * every requested JID maps to {anyElementValue} when a
 * stored unexpired receiver token exists, else null.
 *
 * @param {string[]} jids - Participant JIDs, map keys.
 * @param {object} entries - Stored tctoken entries by JID.
 * @param {object} params - From tcBucketParams.
 * @param {number} [nowSeconds] - Unix seconds.
 * @returns {Map<string, object | null>} Permission map.
 */
export function buildPermissionTokenMap(jids, entries, params, nowSeconds) {
    const map = new Map();
    for (const jid of jids ?? []) {
        const entry = entries?.[jid];
        const bytes = tokenBytes(entry);
        const usable = bytes && !isTcTokenExpiredAt(entry?.timestamp, params, nowSeconds);
        map.set(jid, usable ? { anyElementValue: bytes } : null);
    }
    return map;
}

/**
 * Metadata-only summary of a permission map and its source
 * entries. Never includes token bytes.
 *
 * @param {Map<string, object | null>} map - From buildPermissionTokenMap.
 * @param {object} entries - Stored tctoken entries by JID.
 * @param {object} params - From tcBucketParams.
 * @param {number} [nowSeconds] - Unix seconds.
 * @returns {object} Coverage counts.
 */
export function summarizePermissionTokenMap(map, entries, params, nowSeconds) {
    let usable = 0;
    let expired = 0;
    let missing = 0;
    let senderDue = 0;
    for (const [jid, value] of map) {
        const entry = entries?.[jid];
        if (value) {
            usable += 1;
        } else if (tokenBytes(entry)) {
            expired += 1;
        } else {
            missing += 1;
        }
        if (shouldSendNewTcTokenAt(entry?.senderTimestamp, params, nowSeconds)) {
            senderDue += 1;
        }
    }
    return { total: map.size, usable, expired, missing, senderDue };
}

/**
 * Fetch the four TC AB props for this account.
 *
 * @param {object} suki - Baileys socket.
 * @returns {Promise<object>} Bucket params plus raw values.
 */
export async function fetchTcBucketParams(suki) {
    const props = {};
    for (const name of TC_TOKEN_AB_PROPS) {
        props[name] = await getAbProp(suki, name).catch(() => null);
    }
    return { props, params: tcBucketParams(props) };
}

/**
 * Permission map for one group's participants from the
 * stored tctoken entries. Baileys stores tokens under the
 * LID form when known, so each participant is looked up by
 * both forms and keyed by the participant JID.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} groupJid - Group JID.
 * @param {object} [store] - Bot store for LID mappings.
 * @returns {Promise<object>} Params, map, and summary.
 */
export async function groupPermissionTokens(suki, groupJid, store) {
    const { props, params } = await fetchTcBucketParams(suki);
    const metadata = await suki.groupMetadata(groupJid);
    const participants = (metadata?.participants ?? []).map((participant) => participant.id);
    const lookup = new Map();
    for (const jid of participants) {
        const forms = [jid];
        let lid;
        try {
            lid = await suki.signalRepository?.lidMapping?.getLIDForPN?.(jid);
        } catch {
            lid = undefined;
        }
        lid = lid ?? store?.getLIDForPN?.(jid);
        if (lid && lid !== jid) {
            forms.push(lid);
        }
        lookup.set(jid, forms);
    }
    const allForms = [...new Set([...lookup.values()].flat())];
    const stored = allForms.length
        ? await suki.authState.keys.get('tctoken', allForms)
        : {};
    const entries = {};
    for (const [jid, forms] of lookup) {
        entries[jid] = forms.map((form) => stored?.[form]).find((entry) => tokenBytes(entry))
            ?? forms.map((form) => stored?.[form]).find(Boolean);
    }
    const nowSeconds = Math.floor(Date.now() / 1000);
    const map = buildPermissionTokenMap(participants, entries, params, nowSeconds);
    return {
        props,
        params,
        participants: participants.length,
        map,
        summary: summarizePermissionTokenMap(map, entries, params, nowSeconds),
        cutoff: tcTokenCutoff(params, nowSeconds),
    };
}
