/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

function editedText(update) {
    const edited = update?.message?.editedMessage?.message;
    if (!edited) {
        return undefined;
    }
    return edited.conversation
        ?? edited.extendedTextMessage?.text
        ?? edited.imageMessage?.caption
        ?? edited.videoMessage?.caption
        ?? undefined;
}

function pollVotes(update) {
    if (!Array.isArray(update?.pollUpdates)) {
        return undefined;
    }
    return update.pollUpdates.map((pollUpdate) => ({
        voter: pollUpdate.pollUpdateMessageKey?.participant
            || pollUpdate.pollUpdateMessageKey?.remoteJid,
        options: (pollUpdate.vote?.selectedOptions ?? []).map(
            (option) => Buffer.from(option).toString('hex').slice(0, 8),
        ),
    }));
}

function eventResponses(update) {
    if (!Array.isArray(update?.eventResponses)) {
        return undefined;
    }
    return update.eventResponses.map((eventResponse) => ({
        responder: eventResponse.eventResponseMessageKey?.participant
            || eventResponse.eventResponseMessageKey?.remoteJid,
        response: eventResponse.response?.response,
    }));
}

/**
 * Logs every message update with the changed fields. Decrypted
 * add-ons surface here: message edits carry their new text, poll
 * votes their selected option hashes, and event responses their
 * answer. Other updates log their shape only.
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
                editedText: editedText(update),
                pollVotes: pollVotes(update),
                eventResponses: eventResponses(update),
            },
            'update pesan',
        );
    }
}
