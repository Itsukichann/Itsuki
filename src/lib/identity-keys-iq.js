/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';

import { deviceExpansion, identityKeysFor, resolveForms } from './security-code.js';

/**
 * Identity-keys IQ, observe-only. Baileys 7.2.4 has no API for
 * this; WA Web's WAWebGetIdentityKeysJob sends iq get, xmlns
 * encrypt, to s.whatsapp.net with an identity child holding one
 * user element per device JID, and parses list children carrying
 * jid, a 1-byte type, and the 32-byte identity key (or an error
 * child with code/text). WA Web resolves the LID device form
 * before querying and stores what comes back; here nothing is
 * stored and no session is asserted, the fetched keys are only
 * compared with whatever identity keys are already in the store.
 */

/**
 * @param {object} suki - Baileys socket.
 * @param {string[]} deviceJids - Device JIDs to query.
 * @returns {object} Binary node ready for suki.query.
 */
export function buildIdentityKeysStanza(suki, deviceJids) {
    return {
        tag: 'iq',
        attrs: {
            id: suki.generateMessageTag(),
            xmlns: 'encrypt',
            type: 'get',
            to: 's.whatsapp.net',
        },
        content: [{
            tag: 'identity',
            attrs: {},
            content: deviceJids.map((jid) => ({
                tag: 'user',
                attrs: { jid },
            })),
        }],
    };
}

function childBytes(node) {
    if (Buffer.isBuffer(node?.content)) {
        return node.content;
    }
    if (node?.content instanceof Uint8Array) {
        return Buffer.from(node.content);
    }
    return undefined;
}

/**
 * Parse the identity IQ result the way WA Web's parser does.
 *
 * @param {object} result - Binary node from suki.query.
 * @returns {Array<object>} One entry per device in the reply.
 */
export function parseIdentityKeysResult(result) {
    const list = (result?.content ?? []).find((node) => node?.tag === 'list');
    const entries = [];
    for (const user of list?.content ?? []) {
        const children = Array.isArray(user?.content) ? user.content : [];
        const error = children.find((node) => node?.tag === 'error');
        if (error) {
            entries.push({
                jid: user?.attrs?.jid,
                error: {
                    code: error.attrs?.code,
                    text: error.attrs?.text,
                },
            });
            continue;
        }
        const type = childBytes(children.find((node) => node?.tag === 'type'));
        const identity = childBytes(children.find((node) => node?.tag === 'identity'));
        entries.push({
            jid: user?.attrs?.jid,
            type: type?.length ? type[0] : undefined,
            identity: identity?.length ? identity : undefined,
            hasAeaEvidence: children.some((node) => node?.tag !== 'type'
                && node?.tag !== 'identity'),
        });
    }
    return entries;
}

/**
 * Short fingerprint of a raw 32-byte identity public key.
 *
 * @param {Buffer} identity - Raw identity key bytes.
 * @returns {string} Grouped SHA-256 hex prefix.
 */
export function identityFingerprint(identity) {
    const hex = createHash('sha256').update(identity).digest('hex');
    return hex.slice(0, 32).replace(/(.{4})(?=.)/g, '$1 ');
}

async function queryForm(suki, userJid) {
    const { devices } = await deviceExpansion(suki, userJid);
    const result = await suki.query(buildIdentityKeysStanza(suki, devices));
    return { form: userJid, devices, entries: parseIdentityKeysResult(result) };
}

/**
 * Fetch identity keys for a contact without asserting sessions.
 * The LID form is tried first like WA Web; when it yields no key
 * and the other form is known, that form is tried too.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} targetJid - Peer user JID, PN or LID form.
 * @returns {Promise<object>} Attempts plus stored-key comparison.
 */
export async function fetchIdentityKeys(suki, targetJid) {
    const forms = await resolveForms(suki, targetJid);
    const ordered = [forms.lid, forms.pn].filter(Boolean);
    const attempts = [];
    let chosen;
    for (const form of ordered) {
        try {
            const attempt = await queryForm(suki, form);
            attempts.push(attempt);
            if (attempt.entries.some((entry) => entry.identity)) {
                chosen = attempt;
                break;
            }
        } catch (error) {
            attempts.push({
                form,
                devices: [],
                entries: [],
                error: error?.message ?? String(error),
                code: error?.output?.statusCode ?? error?.statusCode,
            });
        }
    }
    chosen ??= attempts[attempts.length - 1];
    const stored = chosen?.entries?.length
        ? await identityKeysFor(suki, chosen.entries.map((entry) => entry.jid))
        : [];
    const entries = (chosen?.entries ?? []).map((entry, index) => {
        const storedKey = stored[index]
            ? Buffer.from(stored[index]).subarray(-32)
            : undefined;
        return {
            ...entry,
            stored: !entry.identity
                ? undefined
                : !storedKey?.length
                    ? 'belum ada di store'
                    : storedKey.equals(entry.identity.subarray(-32))
                        ? 'sama dengan store'
                        : 'BEDA dengan store',
        };
    });
    return { forms, attempts, chosenForm: chosen?.form, entries };
}
