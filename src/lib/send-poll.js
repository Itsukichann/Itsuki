/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { prepareWAMessageMedia } from '@whiskeysockets/baileys';

const SETTING_PREFIX = 'poll-actions:';

/**
 * Send a poll whose options can carry hidden actions. Each option
 * is a label, or a label with an action text; the mapping is kept
 * in the store under the sent poll's id, so a later vote can be
 * turned back into the action as an ordinary message from the
 * voter. Options without an action vote as plain text.
 *
 * @param {object} opts - Poll to send.
 * @param {(content: object) => Promise<import('@whiskeysockets/baileys').WAMessage>} opts.send - Sends the poll content and returns the sent message, e.g. `m.reply`.
 * @param {import('../store/index.js').StoreHandle} opts.store - Store holding the action mapping.
 * @param {string} opts.name - Poll question.
 * @param {Array<string | { label: string, action?: string, image?: Buffer }>} opts.options - Option labels with optional hidden actions or images. When any option carries an image, every option must, and the poll becomes an image poll.
 * @param {(file: object, opts: object) => Promise<object>} [opts.upload] - Media uploader, `suki.waUploadToServer`; required for image options.
 * @param {number} [opts.selectableCount] - How many options a voter may pick; default 1.
 * @returns {Promise<import('@whiskeysockets/baileys').WAMessage>} The sent poll message.
 */
export async function sendPoll({ send, store, name, options, selectableCount = 1, upload }) {
    const normalized = options.map((option) => (typeof option === 'string'
        ? { label: option }
        : option));
    const imageOptions = normalized.filter((option) => option.image);
    if (imageOptions.length > 0 && imageOptions.length !== normalized.length) {
        throw new Error('Semua opsi poll gambar harus punya gambar.');
    }
    let optionImageHashes;
    if (imageOptions.length > 0) {
        optionImageHashes = await Promise.all(normalized.map(async (option) => {
            const media = await prepareWAMessageMedia({ image: option.image }, { upload });
            return media.imageMessage.fileSha256;
        }));
    }
    const sent = await send({
        poll: {
            name,
            values: normalized.map((option) => option.label),
            selectableCount,
            ...(optionImageHashes ? { contentType: 'IMAGE', optionImageHashes } : {}),
        },
    });
    if (optionImageHashes && sent?.key) {
        await Promise.all(normalized.map((option) => send({
            image: option.image,
            caption: option.label,
            association: { type: 'MEDIA_POLL', parent: sent.key },
        })));
    }
    const actions = {};
    for (const option of normalized) {
        if (option.action) {
            actions[option.label] = option.action;
        }
    }
    if (sent?.key?.id && Object.keys(actions).length > 0) {
        store.setSetting(`${SETTING_PREFIX}${sent.key.id}`, JSON.stringify(actions));
    }
    return sent;
}

/**
 * The hidden action mapped to a poll option label, if the poll was
 * sent through `sendPoll` with one.
 *
 * @param {import('../store/index.js').StoreHandle} store - Store holding the action mapping.
 * @param {string} pollId - Message id of the poll.
 * @param {string} label - Voted option label.
 * @returns {string | undefined} The action text, or undefined.
 */
export function pollAction(store, pollId, label) {
    try {
        const raw = store?.getSetting?.(`${SETTING_PREFIX}${pollId}`);
        if (!raw) {
            return undefined;
        }
        const actions = JSON.parse(raw);
        return typeof actions?.[label] === 'string' ? actions[label] : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Drop a poll's action mapping, so its options stop triggering
 * actions. Used after the first action vote, keeping action polls
 * one-shot.
 *
 * @param {import('../store/index.js').StoreHandle} store - Store holding the action mapping.
 * @param {string} pollId - Message id of the poll.
 */
export function deletePollActions(store, pollId) {
    try {
        store?.deleteSetting?.(`${SETTING_PREFIX}${pollId}`);
    } catch {
        // A mapping that survives only risks a repeated action.
    }
}
