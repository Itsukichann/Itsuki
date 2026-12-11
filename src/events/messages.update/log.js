/**
 * Logs every message update with the changed fields only. The proto
 * payload itself is never logged, only its shape and the starred flag.
 *
 * @param {unknown} payload - Raw `messages.update` payload: an array of update/key pairs.
 * @param {object} ctx - Handler context.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function catatUpdate(payload, { logger }) {
    if (!Array.isArray(payload)) {
        return;
    }
    for (const item of payload) {
        const key = item?.key ?? {};
        const update = item?.update ?? {};
        logger?.info(
            {
                module: 'message-update-log',
                chat: key.remoteJid,
                messageId: key.id,
                fromMe: key.fromMe === true,
                changed: Object.keys(update),
                starred: update.starred,
                edited: update.message !== undefined && update.message !== null,
            },
            'update pesan',
        );
    }
}
