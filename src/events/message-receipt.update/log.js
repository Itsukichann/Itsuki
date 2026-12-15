/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

function toNumber(value) {
    if (typeof value === 'number') {
        return value;
    }
    if (value !== null && typeof value === 'object' && typeof value.toNumber === 'function') {
        return value.toNumber();
    }
    return undefined;
}

/**
 * Logs every message receipt with its delivery status, derived from
 * the timestamps the receipt carries: played, read, or received.
 *
 * @param {unknown} payload - Raw `message-receipt.update` payload: an array of key/receipt pairs.
 * @param {object} ctx - Handler context.
 * @param {import('pino').Logger} [ctx.logger] - Bot logger.
 */
export async function catatReceipt(payload, { logger }) {
    if (!Array.isArray(payload)) {
        return;
    }
    for (const item of payload) {
        const key = item?.key ?? {};
        const receipt = item?.receipt ?? {};
        const receiptTimestamp = toNumber(receipt.receiptTimestamp);
        const readTimestamp = toNumber(receipt.readTimestamp);
        const playedTimestamp = toNumber(receipt.playedTimestamp);
        logger?.info(
            {
                module: 'receipt-log',
                chat: key.remoteJid,
                messageId: key.id,
                fromMe: key.fromMe === true,
                user: receipt.userJid,
                status: playedTimestamp !== undefined ? 'played' : readTimestamp !== undefined ? 'read' : 'received',
                receiptTimestamp,
                readTimestamp,
                playedTimestamp,
            },
            'receipt pesan',
        );
    }
}
