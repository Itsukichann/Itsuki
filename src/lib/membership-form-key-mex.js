/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';

/**
 * Membership-form key MEX metadata only. Baileys 7.2.4 has no
 * membership-form or group root key API (checked: no such export
 * or MEX helper; the bot's group-root-key-observe.js only watches
 * protocol types 42/43/44 passively), and wa-diff carries no
 * membership-form MEX module, so no persisted query id is known
 * and none is guessed here. The fetch below therefore requires
 * an explicit query id from the caller and uses the same w:mex
 * iq shape bot-signature.js and ohai-hpke.js already use. Any
 * key material in a reply is reduced to byte length plus a short
 * SHA-256 fingerprint; raw bytes never leave this module.
 * Post-quantum fields, if a reply ever carries them, are counted
 * and ignored: no PQ parsing, derivation, or storage.
 */

export const MEMBERSHIP_FORM_AB_PROPS = [
    'group_enc_key_enabled',
    'group_membership_form_setting_enabled',
    'group_membership_form_join_enabled',
    'group_membership_form_key_fingerprint_send_enabled',
    'groups_mex_fetch_membership_approval_requests_enabled',
];

const KEY_FIELD = /(key|fingerprint|secret)/i;
const PQ_FIELD = /(pq|post.?quantum|kyber|mlkem|kem)/i;
const MAX_DEPTH = 6;
const MAX_ENTRIES = 64;

function fingerprintOf(bytes) {
    return createHash('sha256').update(bytes).digest('hex').slice(0, 16);
}

function bytesOf(value) {
    if (value instanceof Uint8Array) {
        return value;
    }
    if (typeof value === 'string' && /^[A-Za-z0-9+/=_-]{16,}$/.test(value)) {
        try {
            const bytes = Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
            return bytes.length >= 16 ? bytes : undefined;
        } catch {
            return undefined;
        }
    }
    return undefined;
}

function walk(value, path, depth, out) {
    if (depth > MAX_DEPTH || out.entries.length >= MAX_ENTRIES) {
        return;
    }
    if (Array.isArray(value)) {
        value.slice(0, MAX_ENTRIES).forEach((item, index) => {
            walk(item, `${path}[${index}]`, depth + 1, out);
        });
        return;
    }
    if (!value || typeof value !== 'object') {
        return;
    }
    for (const [name, item] of Object.entries(value)) {
        const childPath = path ? `${path}.${name}` : name;
        if (PQ_FIELD.test(name)) {
            out.pqFieldsIgnored += 1;
            continue;
        }
        if (KEY_FIELD.test(name)) {
            const bytes = bytesOf(item);
            if (bytes) {
                out.entries.push({
                    path: childPath,
                    bytes: bytes.byteLength,
                    fingerprint: fingerprintOf(bytes),
                });
                continue;
            }
            if (typeof item === 'number' || typeof item === 'string') {
                out.entries.push({ path: childPath, value: String(item).slice(0, 64) });
                continue;
            }
        }
        if (/(id|version|timestamp|expir|created|updated|status|enabled)/i.test(name)
            && (typeof item === 'number' || typeof item === 'boolean'
                || (typeof item === 'string' && item.length <= 64))) {
            out.meta.push({ path: childPath, value: item });
            continue;
        }
        walk(item, childPath, depth + 1, out);
    }
}

/**
 * Reduce a MEX reply (parsed JSON, JSON text, or bytes) to
 * metadata: key fingerprints and lengths, id/version/timestamp
 * fields, and a count of ignored PQ fields. Never throws.
 *
 * @param {unknown} reply - Parsed object, JSON string, or Buffer.
 * @returns {object} Metadata verdict; `ok:false` with a reason when unreadable.
 */
export function membershipFormKeyMetadata(reply) {
    let parsed = reply;
    if (reply instanceof Uint8Array || typeof reply === 'string') {
        const text = reply instanceof Uint8Array
            ? Buffer.from(reply).toString('utf8')
            : reply;
        try {
            parsed = JSON.parse(text);
        } catch {
            return {
                ok: false,
                reason: 'non-json',
                replyBytes: Buffer.byteLength(text),
            };
        }
    }
    if (!parsed || typeof parsed !== 'object') {
        return { ok: false, reason: 'empty' };
    }
    const out = { entries: [], meta: [], pqFieldsIgnored: 0 };
    walk(parsed?.data ?? parsed, '', 0, out);
    return {
        ok: true,
        keyEntries: out.entries,
        meta: out.meta.slice(0, MAX_ENTRIES),
        pqFieldsIgnored: out.pqFieldsIgnored,
        hasKeyMaterial: out.entries.some((entry) => entry.fingerprint),
    };
}

/**
 * Fetch membership-form key metadata over MEX. The persisted
 * query id must be supplied by the caller; without one this
 * refuses rather than guessing an id.
 *
 * @param {object} suki - Baileys socket.
 * @param {object} opts
 * @param {string} opts.queryId - Persisted MEX query id.
 * @param {object} [opts.variables] - Query variables.
 * @returns {Promise<object>} Metadata from membershipFormKeyMetadata.
 */
export async function fetchMembershipFormKeyMetadata(suki, { queryId, variables = {} } = {}) {
    if (!queryId || typeof queryId !== 'string') {
        return { ok: false, reason: 'query-id-required' };
    }
    const result = await suki.query({
        tag: 'iq',
        attrs: {
            id: suki.generateMessageTag(),
            type: 'get',
            to: '@s.whatsapp.net',
            xmlns: 'w:mex',
        },
        content: [{
            tag: 'query',
            attrs: { query_id: queryId },
            content: Buffer.from(JSON.stringify({ variables })),
        }],
    });
    const node = (result?.content ?? []).find((child) => child?.tag === 'result');
    return membershipFormKeyMetadata(node?.content ?? '');
}
