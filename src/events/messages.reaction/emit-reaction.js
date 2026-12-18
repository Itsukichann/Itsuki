/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { deferAddon, parentKnown, registerOrphanReplay } from '../../lib/orphan-addons.js';

registerOrphanReplay('reaction', (item, ctx) => emitReaksiSebagaiPesan([item], ctx, true));

/**
 * Re-emit reactions as ordinary incoming messages, so the router,
 * log, and handlers see them like any other text. Removing a
 * reaction (empty text) emits nothing. A reaction whose target
 * message is not stored yet is deferred and replayed once the
 * target arrives through history or a later upsert.
 *
 * @param {unknown} payload - Raw `messages.reaction` payload: an array of key/reaction pairs.
 * @param {object} ctx - Handler context.
 * @param {import('@whiskeysockets/baileys').WASocket} [ctx.suki] - Socket whose event emitter receives the re-emitted message.
 * @param {boolean} [replayed] - True when replaying a deferred reaction.
 */
export async function emitReaksiSebagaiPesan(payload, { suki, store }, replayed = false) {
    if (!Array.isArray(payload) || typeof suki?.ev?.emit !== 'function') {
        return;
    }
    for (const item of payload) {
        const targetKey = item?.key;
        const reaction = item?.reaction;
        const reactionKey = reaction?.key;
        if (!targetKey?.remoteJid || !reaction?.text) {
            continue;
        }
        if (!reactionKey?.remoteJid || !reactionKey?.id || reactionKey.fromMe === true) {
            continue;
        }
        if (!replayed && store && !parentKnown(store, targetKey)) {
            deferAddon(store, {
                kind: 'reaction',
                parentKey: targetKey,
                dedupeId: reactionKey.id,
                payload: item,
            });
            continue;
        }
        try {
            const emitted = {
                key: reactionKey,
                message: { conversation: `Reaksi: ${reaction.text}` },
                messageTimestamp: Math.floor(
                    Number(reaction.senderTimestampMs ?? Date.now()) / 1000,
                ),
            };
            try {
                store?.putMessage(emitted);
            } catch {
                // Storing is best-effort; the emit still happens.
            }
            suki.ev.emit('messages.upsert', { messages: [emitted], type: 'notify' });
        } catch {
            // A failed re-emit leaves the reaction as it arrived.
        }
    }
}
