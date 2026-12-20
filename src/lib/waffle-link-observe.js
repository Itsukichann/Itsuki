/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Waffle link state observe, no issuance. Baileys 7.2.4
 * checked first: the only Waffle surface proven in this tree
 * is the WA_WAFFLE (4) bot-signature proof use case in
 * bot-signature.js; no link/issuance API is exposed. This
 * module reads Waffle-shaped markers from a payload already
 * in hand and classifies the observed link state; it never
 * requests, issues, links, or unlinks anything.
 */

import { extractBotSignatureInput } from './bot-signature.js';

const WAFFLE_USE_CASE = 4;

function walk(value, depth, seen, visit) {
    if (!value || typeof value !== 'object' || depth > 10 || seen.has(value)) {
        return;
    }
    seen.add(value);
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
        return;
    }
    visit(value);
    for (const child of Object.values(value)) {
        walk(child, depth + 1, seen, visit);
    }
}

/**
 * @param {object} payload - Message or metadata object in hand.
 * @returns {object} Observed Waffle link state, observe-only.
 */
export function observeWaffleLink(payload) {
    const input = extractBotSignatureInput(payload);
    const waffleProofs = input.proofs.filter((proof) => {
        const useCase = typeof proof?.useCase === 'string'
            ? Number(proof.useCase)
            : proof?.useCase;
        return useCase === WAFFLE_USE_CASE || proof?.useCase === 'WA_WAFFLE';
    });
    const markers = new Set();
    walk(payload ?? {}, 0, new WeakSet(), (node) => {
        for (const key of Object.keys(node)) {
            if (/waffle/i.test(key)) {
                markers.add(key);
            }
        }
    });
    return {
        state: waffleProofs.length
            ? 'waffle-proof-present'
            : markers.size
                ? 'waffle-metadata-only'
                : 'no-waffle-state-observed',
        waffleProofCount: waffleProofs.length,
        markers: [...markers].sort(),
        issued: false,
        note: 'Observasi saja; tidak ada issuance/link Waffle diminta atau dibuat.',
    };
}

/**
 * @returns {{ok: boolean, checks: string[]}} Mock self-test result.
 */
export function waffleLinkMockSelfTest() {
    const checks = [];
    const proof = observeWaffleLink({
        messageContextInfo: {
            botMetadata: {
                verificationMetadata: { proofs: [{ useCase: 4 }] },
            },
        },
    });
    checks.push(`proof=${proof.state},issued=${proof.issued}`);
    const meta = observeWaffleLink({ waffleLink: { linked: true } });
    checks.push(`meta=${meta.state}`);
    const none = observeWaffleLink({ conversation: 'halo' });
    checks.push(`none=${none.state}`);
    const ok = proof.state === 'waffle-proof-present'
        && meta.state === 'waffle-metadata-only'
        && none.state === 'no-waffle-state-observed'
        && proof.issued === false;
    return { ok, checks };
}
