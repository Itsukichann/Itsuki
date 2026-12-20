/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';

import { jidDecode, jidNormalizedUser } from '@whiskeysockets/baileys';

import { deviceJids, identityKeysFor, resolveForms } from './security-code.js';

/**
 * Key Transparency lookup. Baileys 7.2.4 has no KT code at all.
 * WA Web (KeyTransparencyWASmaxClient) sends one iq get with
 * xmlns key_transparency: a multi_serialized_lookup version 2
 * sibling to one single_serialized_lookup per user, each with an
 * auditor selection (cloudflare), a user label, and optionally
 * one device_key node per known device carrying that device's
 * identity key as 32 raw bytes (KeyTransparencyLocalKeyRetrieval
 * strips the 0x05 Signal prefix). The client never sends the
 * schema's optional lid attribute; an earlier bot version sent
 * it plus 33-byte keys and the server never answered (408), so
 * the stanza now matches the client shape exactly. WA Web's own
 * label is an fbid @msgr JID from the Messenger surface; the bot
 * labels the phone-number JID instead, which is the part still
 * unproven live.
 * The answer carries a serialized history proof plus a root_hash
 * node (epoch, 32-byte hash, 64-byte meta signature, optional
 * auditor_signature with message/pub_key/signature). Full proof
 * verification runs in WA Web's KT WASM, which the bot does not
 * have, so this reports the proof metadata and fingerprints
 * only; it never claims the identity is verified.
 */

const QUERY_TIMEOUT_MS = 20000;

function child(node, tag) {
    return (node?.content ?? []).find((entry) => entry?.tag === tag);
}

function bytesOf(node) {
    const content = node?.content;
    if (!content) {
        return undefined;
    }
    return Buffer.isBuffer(content) ? content : Buffer.from(content);
}

function fingerprint(bytes) {
    return bytes ? createHash('sha256').update(bytes).digest('hex').slice(0, 16) : undefined;
}

/**
 * Build the multi_serialized_lookup iq stanza for one user.
 *
 * @param {object} opts - Stanza options.
 * @param {string} opts.id - Iq stanza id.
 * @param {string} opts.labelJid - User label JID (phone form when known).
 * @param {Array<{device: number, identityKey: Buffer}>} [opts.deviceKeys] - Known device identity keys.
 * @returns {object} Binary node ready for suki.query.
 */
export function buildKeyTransparencyStanza(opts) {
    const lookup = [
        { tag: 'auditor', attrs: { id: 'cloudflare' } },
        { tag: 'user', attrs: { label: opts.labelJid } },
        ...(opts.deviceKeys ?? []).map((entry) => ({
            tag: 'device_key',
            attrs: { id: String(entry.device) },
            content: entry.identityKey,
        })),
    ];
    return {
        tag: 'iq',
        attrs: { id: opts.id, type: 'get', xmlns: 'key_transparency', to: 's.whatsapp.net' },
        content: [
            { tag: 'multi_serialized_lookup', attrs: { version: '2' } },
            { tag: 'single_serialized_lookup', attrs: {}, content: lookup },
        ],
    };
}

/**
 * Parse a KT iq result into proof metadata.
 *
 * @param {object} node - Iq result node.
 * @returns {object} Verdict: proof, lookup-error, or empty.
 */
export function parseKeyTransparencyResponse(node) {
    const proof = child(node, 'single_serialized_proof');
    if (!proof) {
        const error = child(node, 'error');
        return error
            ? { kind: 'lookup-error', code: error.attrs?.code, text: error.attrs?.text }
            : { kind: 'empty' };
    }
    const error = child(proof, 'error');
    if (error) {
        return { kind: 'lookup-error', code: error.attrs?.code, text: error.attrs?.text };
    }
    const serialized = bytesOf(child(proof, 'serialized_proof'));
    const rootHash = child(proof, 'root_hash');
    const hashNode = child(rootHash, 'hash');
    const signatureNode = child(rootHash, 'signature');
    const auditor = child(rootHash, 'auditor_signature');
    return {
        kind: 'proof',
        proofBytes: serialized?.length ?? 0,
        proofFingerprint: fingerprint(serialized),
        epoch: hashNode?.attrs?.epoch,
        rootHashBytes: bytesOf(hashNode)?.length ?? 0,
        rootHashFingerprint: fingerprint(bytesOf(hashNode)),
        metaSignatureBytes: bytesOf(signatureNode)?.length ?? 0,
        auditor: auditor
            ? {
                id: auditor.attrs?.id,
                messageBytes: bytesOf(child(auditor, 'message'))?.length ?? 0,
                pubKeyBytes: bytesOf(child(auditor, 'pub_key'))?.length ?? 0,
                signatureBytes: bytesOf(child(auditor, 'signature'))?.length ?? 0,
            }
            : undefined,
    };
}

/**
 * Look one contact up in Key Transparency, read-only.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} targetJid - Peer user JID, PN or LID form.
 * @returns {Promise<object>} Proof metadata plus device counts.
 */
export async function lookupKeyTransparency(suki, targetJid) {
    const forms = await resolveForms(suki, targetJid);
    const wire = forms.lid ?? forms.pn;
    const devices = await deviceJids(suki, wire);
    const keys = await identityKeysFor(suki, devices);
    const deviceKeys = devices
        .map((jid, index) => {
            const stored = keys[index] ? Buffer.from(keys[index]) : undefined;
            const identityKey = stored?.length === 33 && stored[0] === 5
                ? stored.subarray(1)
                : stored;
            return {
                device: jidDecode(jid)?.device ?? 0,
                identityKey: identityKey?.length === 32 ? identityKey : undefined,
            };
        })
        .filter((entry) => entry.identityKey);
    const result = await suki.query(buildKeyTransparencyStanza({
        id: suki.generateMessageTag(),
        labelJid: forms.pn ?? jidNormalizedUser(targetJid),
        deviceKeys,
    }), QUERY_TIMEOUT_MS);
    return {
        ...parseKeyTransparencyResponse(result),
        devices: devices.length,
        deviceKeysSent: deviceKeys.length,
    };
}
