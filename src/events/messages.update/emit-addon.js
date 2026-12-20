/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';

import { carryBotSignatureProofToEdit } from '../../lib/bot-signature.js';
import { deferAddon, parentKnown, registerOrphanReplay } from '../../lib/orphan-addons.js';
import { deletePollActions, pollAction } from '../../lib/send-poll.js';

registerOrphanReplay('addon-update', (item, ctx) => emitAddonSebagaiPesan([item], ctx, true));

function messageText(content) {
    let current = content;
    while (current && typeof current === 'object') {
        const wrapped = current.ephemeralMessage?.message
            ?? current.viewOnceMessage?.message
            ?? current.viewOnceMessageV2?.message
            ?? current.documentWithCaptionMessage?.message;
        if (!wrapped) {
            break;
        }
        current = wrapped;
    }
    if (!current || typeof current !== 'object') {
        return undefined;
    }
    if (typeof current.conversation === 'string') {
        return current.conversation;
    }
    for (const field of ['extendedTextMessage', 'imageMessage', 'videoMessage', 'documentMessage']) {
        const body = current[field];
        if (typeof body?.text === 'string') {
            return body.text;
        }
        if (typeof body?.caption === 'string') {
            return body.caption;
        }
    }
    return undefined;
}

function pollOptionName(store, key, optionHash) {
    const poll = store?.getMessage?.(key)
        ?? store?.getMessage?.({ ...key, fromMe: !(key.fromMe === true) });
    const options = poll?.pollCreationMessage?.options
        ?? poll?.pollCreationMessageV2?.options
        ?? poll?.pollCreationMessageV3?.options
        ?? poll?.pollCreationMessageV5?.options
        ?? poll?.pollCreationMessageV6?.options
        ?? [];
    const wanted = Buffer.from(optionHash).toString('hex');
    for (const option of options) {
        const name = option?.optionName;
        if (name && (option.optionHash === wanted
            || createHash('sha256').update(name).digest('hex') === wanted)) {
            return name;
        }
    }
    return undefined;
}

/**
 * Re-emit decrypted add-ons as ordinary incoming messages. Baileys
 * surfaces message edits and poll votes through `messages.update`;
 * emitting them again as `messages.upsert` lets the log and
 * handlers treat them like any other text message. Edits carry an
 * `edited` flag plus `editTextChanged`, so the router re-runs a
 * command only when the text actually changed; identical-text
 * edits (late link-preview renders) are skipped there.
 * The edit keeps its original key, so the store ends up holding
 * the edited content. Failures are swallowed.
 *
 * @param {unknown} payload - Raw `messages.update` payload: an array of update/key pairs.
 * @param {object} ctx - Handler context.
 * @param {import('@whiskeysockets/baileys').WASocket} [ctx.suki] - Socket whose event emitter receives the re-emitted message.
 * @param {import('../../store/index.js').StoreHandle} [ctx.store] - Store lookup for poll option names.
 */

function emitStored(suki, store, message) {
    try {
        store?.putMessage(message);
    } catch {
        // Storing is best-effort; the emit still happens.
    }
    suki.ev.emit('messages.upsert', { messages: [message], type: 'notify' });
}

export async function emitAddonSebagaiPesan(payload, { suki, store }, replayed = false) {
    if (!Array.isArray(payload) || typeof suki?.ev?.emit !== 'function') {
        return;
    }
    for (const item of payload) {
        const key = item?.key;
        const update = item?.update ?? {};
        if (!key?.remoteJid || !key?.id) {
            continue;
        }
        try {
            const edited = update.message?.editedMessage?.message;
            if (edited && key.fromMe !== true) {
                const original = store?.getMessage?.(key)
                    ?? store?.getMessage?.({ ...key, fromMe: !(key.fromMe === true) });
                const editTextChanged = original === undefined
                    || messageText(original) !== messageText(edited);
                if (original !== undefined) {
                    carryBotSignatureProofToEdit(original, edited);
                }
                emitStored(suki, store, {
                    key,
                    message: edited,
                    messageTimestamp: update.messageTimestamp,
                    edited: true,
                    editTextChanged,
                });
                continue;
            }
            const orphanAddon = !replayed && store && key.fromMe === true
                && (Array.isArray(update.pollUpdates) || Array.isArray(update.eventResponses))
                && !parentKnown(store, key);
            if (orphanAddon) {
                deferAddon(store, {
                    kind: 'addon-update',
                    parentKey: key,
                    dedupeId: `${key.id}:${update.pollUpdates?.[0]?.pollUpdateMessageKey?.id
                        ?? update.eventResponses?.[0]?.eventResponseMessageKey?.id ?? ''}`,
                    payload: item,
                });
                continue;
            }
            if (Array.isArray(update.pollUpdates) && key.fromMe === true) {
                for (const pollUpdate of update.pollUpdates) {
                    const voteKey = pollUpdate.pollUpdateMessageKey;
                    if (!voteKey?.remoteJid || !voteKey?.id || voteKey.fromMe === true) {
                        continue;
                    }
                    const names = (pollUpdate.vote?.selectedOptions ?? []).map(
                        (option) => pollOptionName(store, key, option)
                            ?? Buffer.from(option).toString('hex').slice(0, 8),
                    );
                    const mapped = names
                        .map((name) => pollAction(store, key.id, name))
                        .find((action) => action?.startsWith('.'));
                    const command = mapped ?? names.find((name) => name.startsWith('.'));
                    if (mapped) {
                        deletePollActions(store, key.id);
                    }
                    emitStored(suki, store, {
                        key: voteKey,
                        message: { conversation: command ?? `Vote poll: ${names.join(', ')}` },
                        messageTimestamp: Math.floor(
                            Number(pollUpdate.senderTimestampMs ?? Date.now()) / 1000,
                        ),
                    });
                }
            }
            if (Array.isArray(update.eventResponses) && key.fromMe === true) {
                const labels = { 1: 'Hadir', 2: 'Tidak hadir', 3: 'Mungkin' };
                for (const eventResponse of update.eventResponses) {
                    const responseKey = eventResponse.eventResponseMessageKey;
                    if (!responseKey?.remoteJid || !responseKey?.id || responseKey.fromMe === true) {
                        continue;
                    }
                    const label = labels[eventResponse.response?.response]
                        ?? String(eventResponse.response?.response ?? '');
                    emitStored(suki, store, {
                        key: responseKey,
                        message: { conversation: `Respons event: ${label}` },
                        messageTimestamp: Math.floor(
                            Number(eventResponse.senderTimestampMs ?? Date.now()) / 1000,
                        ),
                    });
                }
            }
        } catch {
            // A failed re-emit leaves the update as it arrived.
        }
    }
}
