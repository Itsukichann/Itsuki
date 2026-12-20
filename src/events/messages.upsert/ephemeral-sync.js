/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { getAbProp } from '../../lib/abprops.js';
import {
    compareEphemeralSettings,
    ephemeralSyncBackoffAllows,
    extractEphemeralSettings,
    getEphemeralSyncSetting,
    isEphemeralDurationAllowed,
    recordEphemeralSyncSetting,
    resolveEphemeralSettings,
    sendEphemeralSyncResponse,
} from '../../lib/ephemeral-sync-response.js';

const SUPPORTED_TYPES = new Set([
    'conversation',
    'extendedTextMessage',
    'imageMessage',
    'videoMessage',
    'audioMessage',
    'documentMessage',
    'stickerMessage',
    'productMessage',
    'pollCreationMessage',
    'pollCreationMessageV2',
    'pollCreationMessageV3',
    'pollCreationMessageV5',
    'pollCreationMessageV6',
]);

/**
 * Automatic ephemeral sync response, WA Web's
 * syncEphemeralSetting: adopt observed DM setting changes,
 * resolve each incoming DM against the local record, and send
 * ESR only when the other party is the out-of-sync side, the
 * ephemeral_sync_response AB prop is on, and the per-chat
 * backoff allows it. Groups, channels, status, and own
 * messages never trigger it.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} ctx - Handler context.
 * @param {object} ctx.suki - Baileys socket.
 * @param {object} [ctx.store] - Bot store.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function sinkronEphemeral(m, { suki, store, logger }) {
    if (m.fromMe || m.isGroup
        || (!m.chat?.endsWith('@s.whatsapp.net') && !m.chat?.endsWith('@lid'))) {
        return;
    }
    const extracted = extractEphemeralSettings(m.message);
    if (!extracted) {
        return;
    }
    const { kind, settings: incoming } = extracted;
    if (kind === 'setting' || kind === 'sync-response') {
        if (incoming && isEphemeralDurationAllowed(incoming.duration)) {
            recordEphemeralSyncSetting(store, m.chat, incoming);
        }
        return;
    }
    if (!SUPPORTED_TYPES.has(m.type)) {
        return;
    }
    if (incoming && !isEphemeralDurationAllowed(incoming.duration)) {
        return;
    }
    const local = getEphemeralSyncSetting(store, m.chat);
    if (!local) {
        if (incoming) {
            recordEphemeralSyncSetting(store, m.chat, resolveEphemeralSettings(incoming, null));
        }
        return;
    }
    const resolved = resolveEphemeralSettings(incoming, local);
    if (!resolved) {
        return;
    }
    if (!compareEphemeralSettings(local, resolved)) {
        recordEphemeralSyncSetting(store, m.chat, resolved);
    }
    if (compareEphemeralSettings(incoming, resolved)
        || (!incoming && resolved.duration === 0)) {
        return;
    }
    const abValue = await getAbProp(suki, 'ephemeral_sync_response').catch(() => null);
    if (abValue !== 'true' && abValue !== '1') {
        return;
    }
    if (!ephemeralSyncBackoffAllows(m.chat)) {
        logger?.info({ module: 'ephemeral-sync', chat: m.chat }, 'ESR held by backoff');
        return;
    }
    await sendEphemeralSyncResponse(suki, m.chat, resolved, store);
    logger?.info(
        { module: 'ephemeral-sync', chat: m.chat, duration: resolved.duration },
        'ephemeral sync response sent',
    );
}
