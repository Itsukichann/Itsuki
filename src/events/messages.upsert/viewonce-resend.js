/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

function mediaBody(message) {
    const body = message?.imageMessage ?? message?.videoMessage ?? message?.audioMessage;
    return body?.mediaKey && (body.directPath || body.url) ? body : undefined;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const polling = new Set();

function storedMedia(m, store) {
    try {
        const stored = store?.getMessage?.(m.key)
            ?? store?.getMessage?.({ ...m.key, fromMe: !(m.key.fromMe === true) });
        return stored && mediaBody(stored) ? stored : undefined;
    } catch {
        return undefined;
    }
}

async function resendAndPoll(m, suki, store) {
    try {
        await suki.requestPlaceholderResend(m.key, m.message);
    } catch {
        return;
    }
    for (let attempt = 0; attempt < 25; attempt += 1) {
        await sleep(1200);
        const stored = storedMedia(m, store);
        if (stored) {
            suki.ev.emit('messages.upsert', {
                messages: [{
                    key: m.key,
                    message: stored,
                    messageTimestamp: m.message?.messageTimestamp,
                }],
                type: 'notify',
            });
            return;
        }
    }
}

/**
 * Read view-once media that arrived as an empty stub: request a
 * placeholder resend from the primary phone, wait for the full
 * message to land in the store, then re-emit it as an ordinary
 * incoming message so downloaders and handlers can use it. The
 * resend and poll run detached so dispatch never waits on them.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} ctx - Handler context.
 * @param {import('@whiskeysockets/baileys').WASocket} [ctx.suki] - Socket for the resend request and re-emit.
 * @param {import('../../store/index.js').StoreHandle} [ctx.store] - Store the resend lands in.
 */
export async function bacaViewOnce(m, { suki, store }) {
    const content = m.message?.message;
    const body = content?.imageMessage
        ?? content?.videoMessage
        ?? content?.audioMessage;
    if (!body?.viewOnce || mediaBody(content)) {
        return;
    }
    if (!m.key?.id || typeof suki?.requestPlaceholderResend !== 'function') {
        return;
    }
    if (storedMedia(m, store)) {
        return;
    }
    const pollKey = `${m.key.remoteJid}:${m.key.id}`;
    if (polling.has(pollKey)) {
        return;
    }
    polling.add(pollKey);
    void resendAndPoll(m, suki, store)
        .catch(() => {})
        .finally(() => polling.delete(pollKey));
}
