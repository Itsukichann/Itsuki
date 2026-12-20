/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { jidNormalizedUser } from '@whiskeysockets/baileys';
import {
    decodeBroadcastEphemeralSetting,
    recordDmEphemeralSetting,
} from '../../lib/broadcast-ephemeral.js';

/**
 * Track DM disappearing settings from message contextInfo
 * (the bot equivalent of WA Web's chat table, feeding
 * broadcast eph_setting), and decode eph_setting on
 * incoming broadcasts. Metadata only in the log.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} ctx - Handler context.
 * @param {import('../../store/index.js').StoreHandle} [ctx.store] - Store.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 * @param {object} [ctx.suki] - Baileys socket.
 */
export async function amatiBroadcastEphemeral(m, { store, logger, suki }) {
    const raw = m.message?.message ?? {};
    const content = raw.extendedTextMessage ?? raw.imageMessage ?? raw.videoMessage
        ?? raw.documentMessage ?? raw.audioMessage ?? raw.stickerMessage;
    const contextInfo = content?.contextInfo;
    if (!m.isGroup && (m.chat?.endsWith('@s.whatsapp.net') || m.chat?.endsWith('@lid'))) {
        if (contextInfo && ('expiration' in contextInfo
            || 'ephemeralSettingTimestamp' in contextInfo)) {
            recordDmEphemeralSetting(
                store,
                m.chat,
                Number(contextInfo.expiration ?? 0),
                Number(contextInfo.ephemeralSettingTimestamp ?? 0),
            );
        }
    }
    const ephSetting = m.message?.ephSetting;
    const sharedSecret = contextInfo?.ephemeralSharedSecret;
    if (!ephSetting || !sharedSecret || !m.chat?.endsWith('@broadcast')) {
        return;
    }
    try {
        const ownLid = suki?.user?.lid ? jidNormalizedUser(suki.user.lid) : undefined;
        const participant = m.message?.key?.participantAlt ?? m.message?.key?.participant;
        if (!ownLid || !participant) {
            return;
        }
        const setting = decodeBroadcastEphemeralSetting({
            broadcastJid: m.chat,
            recipientJid: ownLid,
            senderJid: participant,
            sharedSecret: Buffer.from(sharedSecret),
            value: ephSetting,
        });
        logger?.info(
            { module: 'broadcast-ephemeral', ...setting },
            'broadcast ephemeral setting decoded',
        );
    } catch (error) {
        logger?.warn(
            { module: 'broadcast-ephemeral', err: error?.message },
            'broadcast ephemeral setting decode failed',
        );
    }
}
