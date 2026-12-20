/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { extractBotSignatureInput } from './bot-signature.js';

/**
 * AI provenance read, observe-only. Baileys 7.2.4 checked
 * first: it carries the proto fields (forwardedAiBotMessageInfo,
 * botMetadata.verificationMetadata proofs, richResponseMessage)
 * but exposes no provenance classifier; signature verification
 * itself already lives in bot-signature.js (.botsig). This
 * module only reads which provenance markers a message carries
 * and never upgrades a marker into a verified claim.
 */

const AI_MARKER_KEYS = [
    'forwardedAiBotMessageInfo',
    'botMetadata',
    'richResponseMessage',
    'aiBotMessageInfo',
    'botGroupMetadata',
];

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
 * @param {object} message - Decoded proto.IMessage-like object.
 * @returns {object} Provenance markers and classification.
 */
export function readAiProvenance(message) {
    const input = extractBotSignatureInput(message);
    const markers = new Set();
    let labelAi = false;
    walk(message, 0, new WeakSet(), (node) => {
        for (const key of AI_MARKER_KEYS) {
            if (node[key] && typeof node[key] === 'object') {
                markers.add(key);
            }
        }
        if (node.isAiGenerated === true || node.aiGenerated === true
            || node.labelAi === true) {
            labelAi = true;
        }
    });
    const useCases = input.proofs.map((proof) => proof?.useCase);
    const classification = input.proofs.length
        ? 'proof-present-unverified-here'
        : input.botJid
            ? 'forwarded-ai-claimed'
            : markers.size || labelAi
                ? 'ai-metadata-only'
                : 'no-ai-provenance';
    return {
        classification,
        markers: [...markers].sort(),
        labelAi,
        botJid: input.botJid,
        botName: input.botName,
        creatorName: input.creatorName,
        isForwarded: input.isForwarded,
        proofCount: input.proofs.length,
        proofUseCases: useCases,
        hasUnifiedData: Boolean(input.unifiedData?.length),
        verified: false,
        note: 'Marker dibaca saja; verifikasi kriptografis tetap lewat .botsig.',
    };
}

/**
 * @returns {{ok: boolean, checks: string[]}} Mock self-test result.
 */
export function aiProvenanceMockSelfTest() {
    const checks = [];
    const plain = readAiProvenance({ conversation: 'halo' });
    checks.push(`plain=${plain.classification}`);
    const claimed = readAiProvenance({
        richResponseMessage: {
            contextInfo: {
                isForwarded: true,
                forwardedAiBotMessageInfo: { botJid: '123@bot', botName: 'Meta AI' },
            },
        },
    });
    checks.push(`claimed=${claimed.classification},forwarded=${claimed.isForwarded}`);
    const proof = readAiProvenance({
        messageContextInfo: {
            botMetadata: { verificationMetadata: { proofs: [{ useCase: 1 }] } },
        },
    });
    checks.push(`proof=${proof.classification},verified=${proof.verified}`);
    const ok = plain.classification === 'no-ai-provenance'
        && claimed.classification === 'forwarded-ai-claimed'
        && proof.classification === 'proof-present-unverified-here'
        && proof.verified === false;
    return { ok, checks };
}
