/**
 * Logs every message reaction with the reacted message and the emoji.
 * An empty reaction text means the reaction was removed.
 *
 * @param {unknown} payload - Raw `messages.reaction` payload: an array of key/reaction pairs.
 * @param {object} ctx - Handler context.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function catatReaksi(payload, { logger }) {
    if (!Array.isArray(payload)) {
        return;
    }
    for (const item of payload) {
        const key = item?.key ?? {};
        const reaction = item?.reaction ?? {};
        const text = typeof reaction.text === 'string' ? reaction.text : '';
        logger?.info(
            {
                module: 'reaction-log',
                chat: key.remoteJid,
                messageId: key.id,
                fromMe: key.fromMe === true,
                reactor: reaction.key?.participant ?? reaction.key?.remoteJid ?? key.participant,
                reaction: text,
                removed: text === '',
            },
            'reaksi pesan',
        );
    }
}
