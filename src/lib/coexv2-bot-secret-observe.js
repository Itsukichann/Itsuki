/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * CoexV2 bot-secret observation, metadata only. WA Web
 * retains a CoexV2 relay bot message secret keyed by the
 * target message key, with an expiry, in an encrypted
 * table (WAWebCoexV2BotSecretStore,
 * WAWebSchemaCoexV2BotSecret), and recovers it for a
 * relay message carrying a targetId, trying the alternate
 * LID/PN message key second
 * (WAWebCoexV2BotSecretLifecycle). Baileys 7.2.4 has no
 * CoexV2 surface at all: no relay detection, no retained
 * secret store, no syncd key-share handler for the bot.
 *
 * Safe version: classify incoming messages that carry
 * bot/relay metadata and record existence metadata only.
 * Secret bytes are never read beyond presence/length,
 * never stored, and nothing is requested, shared, or
 * decrypted. Retention itself stays unimplemented until
 * a live relay sample proves the exact field shapes.
 */

import { createHash } from 'node:crypto';

const SETTING = 'coexv2-bot-secret-observations';
const MAX_ENTRIES = 100;

function bytesLength(value) {
    if (!value) {
        return 0;
    }
    if (value instanceof Uint8Array) {
        return value.length;
    }
    if (typeof value === 'string') {
        return Buffer.from(value, 'base64').length;
    }
    if (Array.isArray(value.data)) {
        return value.data.length;
    }
    return 0;
}

function unwrap(content) {
    let current = content;
    for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
        const inner = current.ephemeralMessage?.message
            ?? current.viewOnceMessage?.message
            ?? current.viewOnceMessageV2?.message
            ?? current.documentWithCaptionMessage?.message
            ?? current.botForwardedMessage?.message;
        if (!inner) {
            break;
        }
        current = inner;
    }
    return current;
}

function fingerprint(value) {
    return createHash('sha256').update(String(value)).digest('hex').slice(0, 12);
}

/**
 * Classify one message for CoexV2/bot-secret signals.
 * Returns undefined when no bot metadata is present.
 *
 * @param {object} message - Raw WAMessage.
 * @returns {object | undefined} Existence metadata only.
 */
export function classifyCoexV2Message(message) {
    const raw = message?.message;
    const content = unwrap(raw);
    const contextInfo = content?.messageContextInfo ?? raw?.messageContextInfo;
    const botMetadata = contextInfo?.botMetadata;
    const forwarded = raw?.botForwardedMessage ?? content?.botForwardedMessage;
    if (!botMetadata && !forwarded) {
        return undefined;
    }
    const targetId = botMetadata?.targetId
        ?? botMetadata?.verificationMetadata?.targetId
        ?? forwarded?.targetId;
    const secretBytes = bytesLength(contextInfo?.messageSecret);
    const expiry = Number(botMetadata?.expiry ?? botMetadata?.secretExpiry) || undefined;
    return {
        at: Number(message?.messageTimestamp) * 1000 || undefined,
        chat: message?.key?.remoteJid,
        messageIdFingerprint: message?.key?.id ? fingerprint(message.key.id) : undefined,
        fromMe: message?.key?.fromMe === true,
        hasBotMetadata: !!botMetadata,
        botMetadataFields: botMetadata ? Object.keys(botMetadata).sort() : [],
        hasBotForwarded: !!forwarded,
        hasTargetId: targetId !== undefined && targetId !== null && targetId !== '',
        hasMessageSecret: secretBytes > 0,
        messageSecretBytes: secretBytes || undefined,
        hasExpiry: expiry !== undefined,
        expiryPast: expiry !== undefined ? expiry * 1000 <= Date.now() : undefined,
        recoveryApplicable: !!botMetadata && targetId !== undefined && targetId !== null,
    };
}

/**
 * Record one classification in the store setting.
 *
 * @param {object} store - Bot store.
 * @param {object} message - Raw WAMessage.
 * @returns {object | undefined} Recorded entry, if any.
 */
export function observeCoexV2Message(store, message) {
    const entry = classifyCoexV2Message(message);
    if (!entry || !store?.getSetting || !store?.setSetting) {
        return entry;
    }
    try {
        const parsed = JSON.parse(store.getSetting(SETTING) ?? '[]');
        const entries = Array.isArray(parsed) ? parsed : [];
        entries.push(entry);
        store.setSetting(SETTING, JSON.stringify(entries.slice(-MAX_ENTRIES)));
    } catch {
        return entry;
    }
    return entry;
}

/**
 * @param {object} store - Bot store.
 * @returns {object[]} Recorded observations, newest last.
 */
export function listCoexV2Observations(store) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(SETTING) ?? '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}
