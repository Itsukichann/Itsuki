/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    extractMessageContent,
    getContentType,
    getStatusMention,
    isGroupStatusMessage,
    isJidGroup,
    jidDecode,
} from '@whiskeysockets/baileys';
import { BotError } from '../lib/errors.js';
import { classifyPlaceholder } from '../lib/placeholder-fanout.js';

const RESPONSE_TYPES = new Set([
    'buttonsResponseMessage',
    'listResponseMessage',
    'templateButtonReplyMessage',
    'interactiveResponseMessage',
]);

const MEDIA_TYPES = new Set([
    'imageMessage',
    'videoMessage',
    'audioMessage',
    'documentMessage',
    'stickerMessage',
]);

function readTextField(body) {
    if (!body || typeof body !== 'object') {
        return undefined;
    }
    if (typeof body.text === 'string') {
        return body.text;
    }
    if (typeof body.conversation === 'string') {
        return body.conversation;
    }
    if (typeof body.caption === 'string') {
        return body.caption;
    }
    if (typeof body.contentText === 'string') {
        return body.contentText;
    }
    if (typeof body.hydratedContentText === 'string') {
        return body.hydratedContentText;
    }
    if (Array.isArray(body.submessages)) {
        const texts = body.submessages
            .map((submessage) => submessage?.messageText)
            .filter((text) => typeof text === 'string' && text);
        if (texts.length > 0) {
            return texts.join('\n');
        }
    }
    return undefined;
}

function readResponsePayload(body, type) {
    if (type === 'buttonsResponseMessage') {
        return body.selectedButtonId ?? body.selectedDisplayText;
    }
    if (type === 'listResponseMessage') {
        const reply = body.singleSelectReply;
        return reply?.selectedRowId ?? reply?.title;
    }
    if (type === 'templateButtonReplyMessage') {
        return body.selectedId ?? body.selectedDisplayText;
    }
    if (type === 'interactiveResponseMessage') {
        const params = body.nativeFlowResponseMessage?.paramsJson;
        if (typeof params !== 'string') {
            return undefined;
        }
        try {
            const parsed = JSON.parse(params);
            return typeof parsed?.id === 'string' ? parsed.id : undefined;
        } catch {
            return undefined;
        }
    }
    return undefined;
}

function extractBody(content) {
    const extracted = extractMessageContent(content);
    const type = getContentType(extracted);
    if (!type) {
        return { body: undefined, type: undefined, isInteractiveResponse: false };
    }
    const body = extracted[type];
    if (typeof body === 'string') {
        return { body, type, isInteractiveResponse: false };
    }
    if (RESPONSE_TYPES.has(type)) {
        const payload = readResponsePayload(body, type);
        return {
            body: typeof payload === 'string' ? payload : undefined,
            type,
            isInteractiveResponse: true,
        };
    }
    return { body: readTextField(body), type, isInteractiveResponse: false };
}

function messageTimestampSeconds(message) {
    const stamp = message?.messageTimestamp;
    if (typeof stamp === 'number') {
        return stamp;
    }
    if (stamp && typeof stamp.toNumber === 'function') {
        return stamp.toNumber();
    }
    return Math.floor(Date.now() / 1000);
}

function readSeconds(body) {
    const seconds = body?.seconds;
    if (typeof seconds === 'number') {
        return seconds;
    }
    if (seconds && typeof seconds.toNumber === 'function') {
        return seconds.toNumber();
    }
    return undefined;
}

function mediaInfo(content) {
    const extracted = extractMessageContent(content);
    const type = getContentType(extracted);
    if (type === undefined || !MEDIA_TYPES.has(type)) {
        return { type, mediaType: undefined, mimetype: undefined, seconds: undefined };
    }
    const body = extracted[type];
    const mimetype = typeof body?.mimetype === 'string' ? body.mimetype : undefined;
    return { type, mediaType: type.replace('Message', ''), mimetype, seconds: readSeconds(body) };
}

/**
 * @typedef {object} QuotedMessage
 * @property {import('@whiskeysockets/baileys').WAMessageKey} key - Key of the quoted message; `fromMe` is false unless determinable.
 * @property {string} sender - Quoted sender JID: the stanza participant, or the chat JID when no participant is carried.
 * @property {string} [text] - Quoted text, when the quoted payload carries any.
 * @property {import('@whiskeysockets/baileys').proto.IMessage} message - The quoted payload, unwrapped with Baileys' own helpers.
 */

/**
 * @typedef {object} MessageContext
 * @property {import('@whiskeysockets/baileys').WAMessageKey} key
 * @property {import('@whiskeysockets/baileys').WAMessage} message - The raw incoming message, for handlers that need fields the context does not surface.
 * @property {string} chat - Remote JID of the chat.
 * @property {string} [sender] - Sender PN JID, when the key carries or resolves one.
 * @property {string} [senderLid] - Sender LID JID, when known.
 * @property {string} [senderNumber] - Bare user portion of the sender PN, when known.
 * @property {string} [pushName]
 * @property {boolean} isGroup
 * @property {boolean} fromMe
 * @property {number} timestamp - Message timestamp in seconds.
 * @property {string} [body] - Extracted text, unwrapped; response payloads resolve to the selected id.
 * @property {QuotedMessage | null} quoted - Normalized quoted message, or null when the stanza carries none.
 * @property {string} [type] - Content type from Baileys' content helpers.
 * @property {number} [mediaSeconds] - Duration in seconds of the resolved media (this message's own media, else the quoted message's), when the media body carries one.
 * @property {boolean} isInteractiveResponse - True when the body came from a button, list, or flow response payload.
 * @property {boolean} isGroupStatus - True when the message is a group status post or an addon flagged as one.
 * @property {{ kind: string, type: string, eligible: boolean } | undefined} placeholder - Fanout placeholder classification, when this message is only a placeholder for content the linked device was not given.
 * @property {boolean} isEdited - True when the message is a re-emitted edit of an earlier message.
 * @property {boolean} editTextChanged - For re-emitted edits, true when the edited text differs from the stored original.
 * @property {{ statusId: string | undefined, statusKey: import('@whiskeysockets/baileys').proto.IMessageKey | undefined, isGroupMention: boolean } | undefined} statusMention - Parsed status mention notice, or undefined when the message is not one.
 * @property {string[]} mentions - JIDs mentioned in this message, from the stanza context info.
 * @property {(content: string | import('@whiskeysockets/baileys').AnyMessageContent, options?: import('@whiskeysockets/baileys').MiscMessageGenerationOptions) => Promise<import('@whiskeysockets/baileys').WAMessage>} reply - Reply in the same chat, quoting this message, through the send adapter.
 * @property {(content: import('@whiskeysockets/baileys').AnyMessageContent, options?: import('@whiskeysockets/baileys').MiscMessageGenerationOptions) => Promise<void>} replyInteractive - Reply with interactive content in the same chat, quoting this message, relayed with the `<biz>` node attached explicitly.
 * @property {(emoji: string) => Promise<import('@whiskeysockets/baileys').WAMessage>} react - React to this message through the send adapter.
 * @property {(type?: 'buffer' | 'stream', options?: object) => Promise<{ type: string, media: Buffer | import('node:stream').Readable, mimetype: string }>} downloadMedia - Download this message's media, falling back to the quoted message's media when this message carries none. The result carries the media kind with the `Message` suffix stripped, the downloaded bytes or stream, and the MIME type.
 * @property {(type?: 'buffer' | 'stream', options?: object) => Promise<Buffer | import('node:stream').Readable>} resolveMedia - Download this message's media, falling back to the quoted message's media when this message carries none, returning the bytes or stream directly.
 */

/**
 * @typedef {object} BuildMOptions
 * @property {import('@whiskeysockets/baileys').WAMessage} message - The decoded incoming message.
 * @property {import('../lib/identity.js').SenderKey} [sender] - Pre-resolved sender key from the event consumer.
 * @property {import('./send.js').SendAdapter} send - The Stage 7 send funnel; the only send path helpers use.
 * @property {import('../lib/media.js').MediaAdapter} media - The Stage 7 media pipeline; the only download path helpers use.
 */

/**
 * Build the per-message context. The context carries identity and
 * content only; the socket is never a field of it, and parse
 * results travel in the second argument to `run`, never here.
 *
 * @param {BuildMOptions} options - Message, sender key, and adapters.
 * @returns {MessageContext} The fresh context for one routed message.
 */
export function buildM(options) {
    const { message, sender = {}, send, media } = options;
    if (!message?.key?.remoteJid) {
        throw new BotError('invalid-message', 'buildM requires a message with a key');
    }
    if (!send || !media) {
        throw new BotError('missing-adapter', 'buildM requires the send and media adapters');
    }

    const key = message.key;
    const chat = key.remoteJid;
    const extracted = extractMessageContent(message.message);
    const { body, type, isInteractiveResponse } = extractBody(message.message);

    let quoted = null;
    let quotedMedia = { type: undefined, mediaType: undefined, mimetype: undefined, seconds: undefined };
    const quotedPayload = extracted?.[type]?.contextInfo?.quotedMessage;
    if (quotedPayload) {
        const quotedMessage = extractMessageContent(quotedPayload);
        const contextInfo = extracted[type].contextInfo;
        const quotedKey = {
            remoteJid: chat,
            id: contextInfo.stanzaId,
            fromMe: false,
        };
        if (typeof contextInfo.participant === 'string') {
            quotedKey.participant = contextInfo.participant;
        }
        quoted = {
            key: quotedKey,
            sender: contextInfo.participant ?? chat,
            message: quotedMessage,
        };
        const quotedText = extractBody(quotedPayload).body;
        if (quotedText !== undefined) {
            quoted.text = quotedText;
        }
        quotedMedia = mediaInfo(quotedMessage);
    }

    const ownMedia = mediaInfo(message.message);

    function mediaTarget() {
        if (ownMedia.mediaType !== undefined) {
            return { target: message, info: ownMedia };
        }
        if (quoted && quotedMedia.mediaType !== undefined) {
            return { target: { key: quoted.key, message: quoted.message }, info: quotedMedia };
        }
        return null;
    }

    const resolvedMedia = mediaTarget();

    const senderNumber = sender.pn === undefined
        ? undefined
        : jidDecode(sender.pn)?.user;

    const mentions = (extracted?.[type]?.contextInfo?.mentionedJid ?? [])
        .filter((jid) => typeof jid === 'string');

    const m = {
        key,
        message,
        chat,
        sender: sender.pn,
        senderLid: sender.lid,
        senderNumber,
        pushName: message.pushName,
        isGroup: isJidGroup(chat),
        fromMe: key.fromMe === true,
        timestamp: messageTimestampSeconds(message),
        body,
        quoted,
        type,
        mediaSeconds: resolvedMedia?.info.seconds,
        isInteractiveResponse,
        isGroupStatus: isGroupStatusMessage(message),
        isEdited: message.edited === true
            || message.message?.editedMessage !== undefined,
        editTextChanged: message.editTextChanged === true,
        isSenderDrop: Array.isArray(message.messageStubParameters)
            && message.messageStubParameters.includes('sender_drop'),
        placeholder: classifyPlaceholder(message),
        statusMention: getStatusMention(message.message),
        commentParentKey: message.commentMetadata?.commentParentKey,
        mentions,

        async reply(content, replyOptions = {}) {
            const normalized = typeof content === 'string' ? { text: content } : content;
            return send.send(chat, normalized, { ...replyOptions, quoted: message });
        },

        async replyInteractive(content, replyOptions = {}) {
            return send.sendInteractive(chat, content, { ...replyOptions, quoted: message });
        },

        async react(emoji) {
            return send.react(chat, key, emoji);
        },

        async downloadMedia(downloadType = 'buffer', downloadOptions = {}) {
            const picked = mediaTarget();
            if (!picked) {
                throw new BotError('no-media', 'neither this message nor the quoted message carries media');
            }
            const downloaded = await media.download(picked.target, downloadType, downloadOptions);
            return {
                type: picked.info.mediaType,
                media: downloaded,
                mimetype: picked.info.mimetype ?? '',
            };
        },

        async resolveMedia(resolveType = 'buffer', resolveOptions = {}) {
            const picked = mediaTarget();
            if (!picked) {
                throw new BotError('no-media', 'neither this message nor the quoted message carries media');
            }
            return media.download(picked.target, resolveType, resolveOptions);
        },
    };

    return m;
}
