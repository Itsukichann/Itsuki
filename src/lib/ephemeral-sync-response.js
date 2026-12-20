/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { generateWAMessageFromContent, proto } from '@whiskeysockets/baileys';

/**
 * Ephemeral sync response (ESR) for 1:1 chats. Baileys 7.2.4
 * only receives it: process-message applies an incoming
 * EPHEMERAL_SYNC_RESPONSE to non-group chats and messages-send
 * hides its decrypt failures, but there is no send API and
 * groupToggleEphemeral is the group iq, a different path.
 * WA Web's WAWebEphemeralSyncResponse sends ESR when an
 * incoming DM's ephemerality settings lose the resolution
 * against the local chat settings
 * (WAWebEphemeralityResolver.resolveExistingChatDMSettings:
 * the newer setting timestamp wins, ties keep the incoming
 * settings), gated by the ephemeral_sync_response AB prop
 * (default off), never to groups, PSA, or bots, with a
 * per-chat backoff of 3 minutes, then 15 minutes, then no
 * more that day. The proto shape is
 * WAWebGenerateEphemeralSyncResponseMessageProto:
 * protocolMessage type EPHEMERAL_SYNC_RESPONSE with
 * ephemeralExpiration, ephemeralSettingTimestamp, and
 * disappearingMode; the receiver drops it when any of those
 * three is missing and rejects durations outside
 * 0/86400/604800/7776000 (WAWebEphemeralIsDurationAllowed).
 * The bot's local chat settings live in its own store record
 * below, seeded by observed setting changes and by manual
 * .esr sends, so an unknown chat is adopted, never corrected.
 */

const SETTING = 'ephemeral-sync-settings';
const MAX_ENTRIES = 500;
const BACKOFF_MS = [3 * 60 * 1000, 15 * 60 * 1000, Infinity];
const DAY_MS = 24 * 60 * 60 * 1000;

export const EPHEMERAL_SYNC_DURATIONS = {
    off: 0,
    '24h': 86400,
    '7d': 604800,
    '90d': 7776000,
};

const INITIATOR_TO_PROTO = {
    chat: proto.DisappearingMode.Initiator.CHANGED_IN_CHAT,
    me: proto.DisappearingMode.Initiator.INITIATED_BY_ME,
    other: proto.DisappearingMode.Initiator.INITIATED_BY_OTHER,
};

const TRIGGER_TO_PROTO = {
    unknown: proto.DisappearingMode.Trigger.UNKNOWN,
    chat_settings: proto.DisappearingMode.Trigger.CHAT_SETTING,
    account_settings: proto.DisappearingMode.Trigger.ACCOUNT_SETTING,
    bulk_change: proto.DisappearingMode.Trigger.BULK_CHANGE,
    unknown_groups: proto.DisappearingMode.Trigger.UNKNOWN_GROUPS,
};

const TRIGGER_FROM_PROTO = Object.fromEntries(
    Object.entries(TRIGGER_TO_PROTO).map(([name, value]) => [value, name]),
);

/**
 * @param {number} duration - Ephemeral duration, seconds.
 * @returns {boolean} True for 0/86400/604800/7776000 only.
 */
export function isEphemeralDurationAllowed(duration) {
    return duration === 0 || duration === 86400 || duration === 604800 || duration === 7776000;
}

function numberOrUndefined(value) {
    if (value === undefined || value === null) {
        return undefined;
    }
    const number = Number(value);
    return Number.isFinite(number) ? number : undefined;
}

function initiatorFromProto(mode, fromMe) {
    switch (mode?.initiator) {
        case proto.DisappearingMode.Initiator.CHANGED_IN_CHAT:
            return 'chat';
        case proto.DisappearingMode.Initiator.INITIATED_BY_ME:
            return fromMe ? 'me' : 'other';
        case proto.DisappearingMode.Initiator.INITIATED_BY_OTHER:
        case proto.DisappearingMode.Initiator.BIZ_UPGRADE_FB_HOSTING:
            return fromMe ? 'other' : 'me';
        default:
            return undefined;
    }
}

function settingsFromMode(mode, fromMe) {
    if (!mode || typeof mode !== 'object') {
        return {};
    }
    return {
        initiator: initiatorFromProto(mode, fromMe),
        trigger: TRIGGER_FROM_PROTO[mode.trigger],
        initiatedByMe: typeof mode.initiatedByMe === 'boolean'
            ? (fromMe ? mode.initiatedByMe : !mode.initiatedByMe)
            : undefined,
    };
}

function unwrap(content) {
    let current = content;
    for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
        const inner = current.ephemeralMessage?.message
            ?? current.viewOnceMessage?.message
            ?? current.viewOnceMessageV2?.message
            ?? current.documentWithCaptionMessage?.message;
        if (!inner) {
            break;
        }
        current = inner;
    }
    return current;
}

/**
 * Read the ephemerality settings one incoming DM carries, from
 * its contextInfo or from an ephemeral protocol message.
 *
 * @param {object} message - Raw WAMessage.
 * @returns {{kind: string, settings: object | null} | undefined} Kind is
 * 'setting' for EPHEMERAL_SETTING, 'sync-response' for
 * EPHEMERAL_SYNC_RESPONSE, 'message' otherwise; settings is null
 * when the message carries no ephemerality fields at all.
 */
export function extractEphemeralSettings(message) {
    const content = unwrap(message?.message);
    if (!content || typeof content !== 'object') {
        return undefined;
    }
    const fromMe = message.key?.fromMe === true;
    const protocol = content.protocolMessage;
    if (protocol && typeof protocol === 'object') {
        const type = numberOrUndefined(protocol.type);
        const kind = type === proto.Message.ProtocolMessage.Type.EPHEMERAL_SETTING
            ? 'setting'
            : type === proto.Message.ProtocolMessage.Type.EPHEMERAL_SYNC_RESPONSE
                ? 'sync-response'
                : undefined;
        if (kind) {
            const duration = numberOrUndefined(protocol.ephemeralExpiration);
            const settingTimestamp = numberOrUndefined(protocol.ephemeralSettingTimestamp)
                ?? numberOrUndefined(message.messageTimestamp);
            if (duration === undefined || settingTimestamp === undefined) {
                return { kind, settings: null };
            }
            return {
                kind,
                settings: {
                    duration,
                    settingTimestamp,
                    initiator: kind === 'setting'
                        ? 'chat'
                        : initiatorFromProto(protocol.disappearingMode, fromMe),
                    ...settingsFromMode(protocol.disappearingMode, fromMe),
                    ...(kind === 'setting' ? { initiator: 'chat' } : {}),
                },
            };
        }
    }
    for (const value of Object.values(content)) {
        const info = value?.contextInfo;
        if (!info || typeof info !== 'object') {
            continue;
        }
        const duration = numberOrUndefined(info.expiration);
        const settingTimestamp = numberOrUndefined(info.ephemeralSettingTimestamp);
        const mode = settingsFromMode(info.disappearingMode, fromMe);
        if (duration === undefined && settingTimestamp === undefined && mode.initiator === undefined) {
            continue;
        }
        return {
            kind: 'message',
            settings: {
                duration: duration ?? 0,
                settingTimestamp,
                ...mode,
            },
        };
    }
    return { kind: 'message', settings: null };
}

function normalizeSettings(settings, nowSeconds) {
    if (!settings
        || (settings.duration == null && settings.settingTimestamp == null && settings.initiator == null)) {
        return null;
    }
    return {
        duration: settings.duration ?? 0,
        settingTimestamp: settings.settingTimestamp ?? nowSeconds,
        initiator: settings.initiator ?? 'chat',
        trigger: settings.trigger ?? 'chat_settings',
        initiatedByMe: settings.initiatedByMe ?? (settings.initiator === 'me'),
    };
}

/**
 * WA Web's resolveExistingChatDMSettings: the newer setting
 * timestamp wins; a tie keeps the incoming settings, taking
 * the local initiator only when it is ChangedInChat.
 *
 * @param {object | null} incoming - Settings the message carried.
 * @param {object | null} local - Stored local chat settings.
 * @param {number} [nowSeconds] - Fallback setting timestamp.
 * @returns {object | null} Resolved settings.
 */
export function resolveEphemeralSettings(incoming, local, nowSeconds = Math.floor(Date.now() / 1000)) {
    const incomingSettings = normalizeSettings(incoming, nowSeconds);
    if (!incomingSettings && !local) {
        return null;
    }
    if (incomingSettings && !local) {
        return {
            ...incomingSettings,
            initiator: incomingSettings.initiator === 'me' ? 'chat' : incomingSettings.initiator,
            trigger: 'chat_settings',
            initiatedByMe: incomingSettings.initiator === 'me',
        };
    }
    if (!incomingSettings && local) {
        return normalizeSettings(local, nowSeconds);
    }
    if (incomingSettings.settingTimestamp > (local.settingTimestamp ?? 0)) {
        return incomingSettings;
    }
    if (incomingSettings.settingTimestamp < (local.settingTimestamp ?? 0)) {
        return normalizeSettings(local, nowSeconds);
    }
    return {
        ...incomingSettings,
        initiator: local.initiator === 'chat' ? 'chat' : incomingSettings.initiator,
    };
}

/**
 * @param {object | null} first - Settings to compare.
 * @param {object | null} second - Settings to compare.
 * @returns {boolean} True when duration, timestamp, and initiator match.
 */
export function compareEphemeralSettings(first, second) {
    return first?.duration === second?.duration
        && first?.settingTimestamp === second?.settingTimestamp
        && first?.initiator === second?.initiator;
}

/**
 * @param {object} store - Bot store.
 * @returns {object} Stored settings by chat JID.
 */
export function readEphemeralSyncSettings(store) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(SETTING) || '{}');
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

/**
 * @param {object} store - Bot store.
 * @param {string} jid - DM chat JID.
 * @returns {object | undefined} Local settings for the chat.
 */
export function getEphemeralSyncSetting(store, jid) {
    return readEphemeralSyncSettings(store)[jid];
}

/**
 * @param {object} store - Bot store.
 * @param {string} jid - DM chat JID.
 * @param {object} settings - Resolved settings to keep as local.
 */
export function recordEphemeralSyncSetting(store, jid, settings) {
    if (!store?.setSetting || !jid || !settings) {
        return;
    }
    const all = readEphemeralSyncSettings(store);
    all[jid] = { ...settings, updatedAt: Date.now() };
    const entries = Object.entries(all)
        .sort((a, b) => (a[1].updatedAt ?? 0) - (b[1].updatedAt ?? 0))
        .slice(-MAX_ENTRIES);
    store.setSetting(SETTING, JSON.stringify(Object.fromEntries(entries)));
}

const backoff = new Map();

/**
 * Per-chat ESR backoff, WA Web's [3min, 15min, exhausted]
 * ladder resetting after a day. The first send is allowed;
 * each recorded send starts the next wait.
 *
 * @param {string} jid - DM chat JID.
 * @param {number} [nowMs] - Current time, for tests.
 * @returns {boolean} True when an ESR may be sent now.
 */
export function ephemeralSyncBackoffAllows(jid, nowMs = Date.now()) {
    const entry = backoff.get(jid);
    if (!entry) {
        return true;
    }
    if (nowMs - entry.dayStart >= DAY_MS) {
        backoff.delete(jid);
        return true;
    }
    const wait = BACKOFF_MS[Math.min(entry.attempts - 1, BACKOFF_MS.length - 1)];
    return nowMs - entry.lastAt >= wait;
}

/**
 * @param {string} jid - DM chat JID.
 * @param {number} [nowMs] - Current time, for tests.
 */
export function recordEphemeralSyncAttempt(jid, nowMs = Date.now()) {
    const entry = backoff.get(jid);
    if (!entry || nowMs - entry.dayStart >= DAY_MS) {
        backoff.set(jid, { attempts: 1, lastAt: nowMs, dayStart: nowMs });
        return;
    }
    entry.attempts += 1;
    entry.lastAt = nowMs;
}

/**
 * Build the EPHEMERAL_SYNC_RESPONSE content for one setting.
 *
 * @param {object} settings - Duration, setting timestamp, initiator.
 * @returns {object} Message content ready to relay.
 */
export function buildEphemeralSyncResponseContent(settings) {
    if (!isEphemeralDurationAllowed(settings?.duration)) {
        throw new Error(`durasi ephemeral tidak diizinkan: ${settings?.duration}`);
    }
    return {
        protocolMessage: {
            type: proto.Message.ProtocolMessage.Type.EPHEMERAL_SYNC_RESPONSE,
            ephemeralExpiration: settings.duration,
            ephemeralSettingTimestamp: settings.settingTimestamp ?? Math.floor(Date.now() / 1000),
            disappearingMode: {
                initiator: INITIATOR_TO_PROTO[settings.initiator] ?? INITIATOR_TO_PROTO.chat,
                trigger: TRIGGER_TO_PROTO[settings.trigger] ?? TRIGGER_TO_PROTO.chat_settings,
                initiatedByMe: settings.initiatedByMe ?? (settings.initiator === 'me'),
            },
        },
    };
}

/**
 * Send an ephemeral sync response to one DM chat and keep the
 * setting as the local record for that chat.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - DM chat JID.
 * @param {object} settings - Settings to sync to the other party.
 * @param {object} [store] - Bot store.
 * @returns {Promise<object>} Sent message.
 */
export async function sendEphemeralSyncResponse(suki, jid, settings, store) {
    if (!jid?.endsWith('@s.whatsapp.net') && !jid?.endsWith('@lid')) {
        throw new Error('ephemeral sync response hanya untuk DM');
    }
    const message = generateWAMessageFromContent(
        jid,
        buildEphemeralSyncResponseContent(settings),
        { userJid: suki.user.id },
    );
    await suki.relayMessage(jid, message.message, { messageId: message.key.id });
    recordEphemeralSyncAttempt(jid);
    recordEphemeralSyncSetting(store, jid, normalizeSettings(settings, Math.floor(Date.now() / 1000)));
    try {
        store?.putMessage?.(message);
    } catch {
        // Persisting the sync marker is best-effort.
    }
    return message;
}
