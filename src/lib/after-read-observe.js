/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Passive after-read ephemeral observation. WA Web gates the
 * feature in WAWebAfterReadUtils (after_read_sending_enabled,
 * after_read_receiver_enabled, after_read_fallback_duration,
 * dm_receiver_after_read_allow_values timers) and Baileys
 * 7.2.4 has no after-read code at all, but the protococktail
 * proto it ships already carries the wire fields:
 * ContextInfo.afterReadDuration on a message,
 * ProtocolMessage.afterReadDuration next to
 * ephemeralExpiration/ephemeralSettingTimestamp/
 * disappearingMode on a setting change, and
 * Conversation.afterReadDuration in history sync (not seen
 * here). WebMessageInfo also carries ephemeralDuration,
 * ephemeralStartTimestamp, and ephemeralExpirationTimestamp.
 * This records metadata only when one of those proven fields
 * is present; it never deletes, expires, or answers anything,
 * and it does not guess fields beyond the proto above.
 */

const SETTING = 'after-read-observations';
const MAX_ENTRIES = 100;
const PROTOCOL_TYPES = { 3: 'EPHEMERAL_SETTING', 4: 'EPHEMERAL_SYNC_RESPONSE' };

function ownNumber(object, field) {
    if (!object || !Object.prototype.hasOwnProperty.call(object, field)) {
        return undefined;
    }
    const value = object[field];
    if (value === undefined || value === null) {
        return undefined;
    }
    const number = Number(value);
    return Number.isFinite(number) ? number : undefined;
}

function disappearingModeOf(mode) {
    if (!mode || typeof mode !== 'object') {
        return undefined;
    }
    return {
        initiator: ownNumber(mode, 'initiator'),
        trigger: ownNumber(mode, 'trigger'),
        initiatedByMe: typeof mode.initiatedByMe === 'boolean' ? mode.initiatedByMe : undefined,
    };
}

function unwrap(content) {
    let current = content;
    let ephemeralWrapper = false;
    for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
        if (current.ephemeralMessage?.message) {
            ephemeralWrapper = true;
            current = current.ephemeralMessage.message;
            continue;
        }
        const inner = current.viewOnceMessage?.message
            ?? current.viewOnceMessageV2?.message
            ?? current.documentWithCaptionMessage?.message;
        if (!inner) {
            break;
        }
        current = inner;
    }
    return { content: current, ephemeralWrapper };
}

/**
 * @param {object} message - Raw WAMessage.
 * @returns {object | undefined} After-read/ephemeral classification, metadata only.
 */
export function classifyAfterRead(message) {
    if (!message?.message || typeof message.message !== 'object') {
        return undefined;
    }
    const { content, ephemeralWrapper } = unwrap(message.message);
    if (!content || typeof content !== 'object') {
        return undefined;
    }
    const carriers = [];
    let afterReadDuration;
    let expiration;
    let ephemeralSettingTimestamp;
    let disappearingMode;
    let contentType;
    for (const [field, value] of Object.entries(content)) {
        if (!value || typeof value !== 'object' || !value.contextInfo) {
            continue;
        }
        const info = value.contextInfo;
        const duration = ownNumber(info, 'afterReadDuration');
        if (duration !== undefined) {
            carriers.push('contextInfo.afterReadDuration');
            afterReadDuration ??= duration;
            contentType ??= field;
        }
        const infoExpiration = ownNumber(info, 'expiration');
        if (infoExpiration !== undefined && infoExpiration > 0) {
            expiration ??= infoExpiration;
            contentType ??= field;
        }
        ephemeralSettingTimestamp ??= ownNumber(info, 'ephemeralSettingTimestamp');
        disappearingMode ??= disappearingModeOf(info.disappearingMode);
    }
    const protocol = content.protocolMessage;
    let protocolType;
    if (protocol && typeof protocol === 'object') {
        const duration = ownNumber(protocol, 'afterReadDuration');
        if (duration !== undefined) {
            carriers.push('protocolMessage.afterReadDuration');
            afterReadDuration ??= duration;
        }
        const protocolExpiration = ownNumber(protocol, 'ephemeralExpiration');
        if (protocolExpiration !== undefined) {
            expiration ??= protocolExpiration;
        }
        ephemeralSettingTimestamp ??= ownNumber(protocol, 'ephemeralSettingTimestamp');
        disappearingMode ??= disappearingModeOf(protocol.disappearingMode);
        const type = ownNumber(protocol, 'type');
        if (type !== undefined && (duration !== undefined || PROTOCOL_TYPES[type])) {
            protocolType = PROTOCOL_TYPES[type] ?? type;
        }
    }
    const ephemeralDuration = ownNumber(message, 'ephemeralDuration');
    const ephemeralStartTimestamp = ownNumber(message, 'ephemeralStartTimestamp');
    const ephemeralExpirationTimestamp = ownNumber(message, 'ephemeralExpirationTimestamp');
    if (ephemeralDuration !== undefined) {
        carriers.push('webMessageInfo.ephemeralDuration');
    }
    const hasEphemeral = ephemeralWrapper
        || expiration !== undefined
        || ephemeralSettingTimestamp !== undefined
        || disappearingMode !== undefined
        || ephemeralDuration !== undefined
        || ephemeralStartTimestamp !== undefined
        || ephemeralExpirationTimestamp !== undefined;
    if (carriers.length === 0 && !hasEphemeral) {
        return undefined;
    }
    return {
        afterRead: carriers.some((carrier) => carrier.includes('afterReadDuration')),
        carriers,
        afterReadDuration,
        contentType,
        protocolType,
        ephemeralWrapper,
        expiration,
        ephemeralSettingTimestamp,
        disappearingMode,
        ephemeralDuration,
        ephemeralStartTimestamp,
        ephemeralExpirationTimestamp,
        ephemeralOffToOn: typeof message.ephemeralOffToOn === 'boolean'
            ? message.ephemeralOffToOn
            : undefined,
        ephemeralOutOfSync: typeof message.ephemeralOutOfSync === 'boolean'
            ? message.ephemeralOutOfSync
            : undefined,
    };
}

/**
 * @param {object} store - Bot store.
 * @param {object} message - Raw WAMessage.
 * @param {object} classification - From classifyAfterRead.
 * @returns {boolean} True when newly recorded.
 */
export function recordAfterReadObservation(store, message, classification) {
    if (!store?.getSetting || !store?.setSetting) {
        return false;
    }
    const key = message?.key ?? {};
    const dedupe = `${key.remoteJid ?? ''}\n${key.id ?? ''}`;
    let entries = [];
    try {
        entries = JSON.parse(store.getSetting(SETTING) || '[]');
    } catch {
        entries = [];
    }
    if (!Array.isArray(entries) || entries.some((entry) => entry.dedupe === dedupe)) {
        return false;
    }
    entries.push({
        dedupe,
        at: Date.now(),
        chat: key.remoteJid,
        sender: key.participant ?? key.remoteJid,
        fromMe: !!key.fromMe,
        isGroup: String(key.remoteJid ?? '').endsWith('@g.us'),
        ...classification,
    });
    store.setSetting(SETTING, JSON.stringify(entries.slice(-MAX_ENTRIES)));
    return true;
}

/**
 * @param {object} store - Bot store.
 * @param {number} [limit] - Newest entries to return.
 * @returns {object[]} Observations, newest first.
 */
export function listAfterReadObservations(store, limit = 20) {
    try {
        const entries = JSON.parse(store?.getSetting?.(SETTING) || '[]');
        return Array.isArray(entries) ? entries.slice(-limit).reverse() : [];
    } catch {
        return [];
    }
}
