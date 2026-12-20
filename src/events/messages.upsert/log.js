/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Logs every incoming message with its full text to the bot log.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} ctx - Handler context.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function catatPesan(m, { logger }) {
    if (m.isSenderDrop === true || m.placeholder) {
        return;
    }
    logger?.info(
        {
            module: 'message-log',
            chat: m.chat,
            sender: m.senderNumber ?? m.senderLid ?? m.sender,
            senderName: m.pushName,
            group: m.isGroup,
            type: m.type,
            messageTimestamp: m.timestamp,
            body: m.body ?? '',
        },
        'pesan masuk',
    );
}
