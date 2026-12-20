/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    extractMessageContent,
    getContentType,
    isHostedPnUser,
    isJidGroup,
    isJidNewsletter,
    isJidStatusBroadcast,
    isLidUser,
    isPnUser,
    normalizeMessageContent,
    proto,
} from '@whiskeysockets/baileys';
import { prepareInteractiveContent } from './interactive.js';
import { BotError } from '../lib/errors.js';
import { flushOrphanAddons } from '../lib/orphan-addons.js';
import { preparePairedMedia } from '../lib/paired-media.js';
import { buildPinContent, PIN_DURATIONS } from '../lib/pin-in-chat.js';

const EDIT_WINDOW_SECONDS = 1200;
const SEND_TIMEOUT_MS = 30000;
const MAX_STATUS_MENTIONS = 5;

// Baileys resets the sender-key memory itself when preparing a retry
// resend, but a first outbound group send has no such recovery. The
// matcher below is deliberately narrow: only signal-layer errors
// qualify, never server rejections, and the send is retried once.
const SENDER_KEY_ERROR_PATTERN = /session|sender key|decrypt|\bmac\b|ratchet/i;

function isSenderKeyError(error) {
    if (!error || typeof error !== 'object' || error instanceof BotError) {
        return false;
    }
    if (error.isBoom === true || typeof error.output?.statusCode === 'number') {
        return false;
    }
    return SENDER_KEY_ERROR_PATTERN.test(String(error.message ?? ''));
}

function deriveRelayFragmentFields() {
    const fields = Object.keys(proto.Message.prototype)
        .filter((key) => typeof proto.Message.prototype[key] !== 'function');
    if (fields.length === 0) {
        throw new BotError('empty-fragment-set', 'proto.Message.prototype yielded no relay fragment fields');
    }
    return fields;
}

function messageTimestampSeconds(message) {
    const stamp = message?.messageTimestamp;
    if (typeof stamp === 'number') {
        return stamp;
    }
    if (stamp && typeof stamp.toNumber === 'function') {
        return stamp.toNumber();
    }
    return undefined;
}

function isPnJid(value) {
    return isPnUser(value) || isHostedPnUser(value);
}

function jidClass(jid) {
    if (isJidGroup(jid)) {
        return 'group';
    }
    if (isJidNewsletter(jid)) {
        return 'newsletter';
    }
    if (isJidStatusBroadcast(jid)) {
        return 'status';
    }
    if (isLidUser(jid)) {
        return 'lid';
    }
    if (isPnJid(jid)) {
        return 'pn';
    }
    return 'other';
}

/**
 * @typedef {object} SendAdapterOptions
 * @property {import('@whiskeysockets/baileys').WASocket} suki - The Baileys socket.
 * @property {import('pino').Logger} logger
 */

/**
 * @typedef {import('@whiskeysockets/baileys').MiscMessageGenerationOptions & { statusMentions?: string[], groupStatus?: boolean }} SendOptions
 */

/**
 * @typedef {object} SendAdapter
 * @property {(jid: string, content: import('@whiskeysockets/baileys').AnyMessageContent, options?: SendOptions) => Promise<import('@whiskeysockets/baileys').WAMessage>} send - The single send funnel.
 * @property {(jid: string, content: import('@whiskeysockets/baileys').AnyMessageContent, options?: SendOptions) => Promise<import('@whiskeysockets/baileys').WAMessage>} sendInteractive - Interactive content validated, then sent through the normal funnel; content must carry no media headers.
 * @property {(jid: string, fragment: import('@whiskeysockets/baileys').proto.IMessage, options?: import('@whiskeysockets/baileys').MessageRelayOptions) => Promise<void>} relay - Fragment-validated relay; unknown keys throw.
 * @property {(jid: string, original: import('@whiskeysockets/baileys').WAMessage, content: import('@whiskeysockets/baileys').AnyMessageContent, options?: SendOptions) => Promise<import('@whiskeysockets/baileys').WAMessage>} edit - Protocol edit wrap; rejects past the 1200-second window.
 * @property {(jid: string, key: import('@whiskeysockets/baileys').WAMessageKey, options?: { groupStatus?: boolean }) => Promise<import('@whiskeysockets/baileys').WAMessage>} deleteMessage - Delete a message by key; `groupStatus` marks a delete targeting a group status.
 * @property {(jid: string, key: import('@whiskeysockets/baileys').WAMessageKey, text: string, options?: { groupStatus?: boolean }) => Promise<import('@whiskeysockets/baileys').WAMessage>} react - React with an emoji; empty text removes the reaction. `groupStatus` marks a reaction targeting a group status.
 * @property {(jid: string, key: import('@whiskeysockets/baileys').WAMessageKey, type: import('@whiskeysockets/baileys').proto.PinInChat.Type, time: number) => Promise<import('@whiskeysockets/baileys').WAMessage>} pin - Pin or unpin; durations 86400 / 604800 / 2592000 only.
 * @property {readonly string[]} fragmentFields - The effective relay fragment set.
 */

/**
 * Create the single send funnel. Sends to the same chat are
 * serialized through a promise chain; sends to different chats
 * are not serialized against each other. The relay fragment set
 * is derived at creation from the installed package's own
 * proto.Message.prototype, the installed schema as the only
 * source. No context info is built by hand:
 * content and options go to Baileys, which builds the envelope.
 *
 * @param {SendAdapterOptions} options - Socket and logger.
 * @returns {SendAdapter} The send funnel.
 */
export function createSendAdapter(options) {
    const { suki, logger, store, senderKeyRotation, fetchResendMissingKeys } = options;
    if (!suki) {
        throw new BotError('missing-socket', 'createSendAdapter requires a socket');
    }

    const log = logger.child({ module: 'send' });
    const fragmentFields = deriveRelayFragmentFields();
    const fragmentSet = new Set(fragmentFields);
    log.info(
        { fragmentFields: fragmentFields.length },
        'relay fragment set derived from proto.Message.prototype',
    );

    const chains = new Map();
    let prepActive = 0;
    const prepWaiters = [];

    async function prepareLimited(jid, content, options) {
        if (prepActive >= 4) {
            await new Promise((resolve) => prepWaiters.push(resolve));
        } else {
            prepActive++;
        }
        try {
            return await preparePairedMedia(jid, content, options);
        } finally {
            const next = prepWaiters.shift();
            if (next) {
                next();
            } else {
                prepActive--;
            }
        }
    }

    function enqueue(jid, work) {
        const previous = chains.get(jid) ?? Promise.resolve();
        const next = previous.then(work, work);
        const tail = next.then(noop, noop);
        chains.set(jid, tail);
        void tail.finally(() => {
            if (chains.get(jid) === tail) {
                chains.delete(jid);
            }
        });
        return next;
    }

    async function timedSendMessage(jid, content, options) {
        const contentType = content && typeof content === 'object'
            ? Object.keys(content).join(',') || 'empty'
            : typeof content;
        const targetClass = jidClass(jid);
        const sendStartedAt = Date.now();
        log.info({ jidClass: targetClass, contentType }, 'sendMessage start');
        let timer;
        try {
            const result = await Promise.race([
                suki.sendMessage(jid, content, options),
                new Promise((resolve, reject) => {
                    timer = setTimeout(() => {
                        log.info(
                            {
                                jidClass: targetClass,
                                contentType,
                                timeoutMs: SEND_TIMEOUT_MS,
                                durationMs: Date.now() - sendStartedAt,
                            },
                            'sendMessage timeout',
                        );
                        log.warn(
                            { jidClass: targetClass, contentType, timeoutMs: SEND_TIMEOUT_MS },
                            'sendMessage timed out; unblocking per-chat queue (underlying send may still complete)',
                        );
                        reject(new BotError('send-timeout', `sendMessage timed out after ${SEND_TIMEOUT_MS}ms`));
                    }, SEND_TIMEOUT_MS);
                }),
            ]);
            log.info(
                {
                    jidClass: targetClass,
                    contentType,
                    durationMs: Date.now() - sendStartedAt,
                },
                'sendMessage done',
            );
            return result;
        } catch (error) {
            if (!(error instanceof BotError && error.code === 'send-timeout')) {
                log.info(
                    {
                        jidClass: targetClass,
                        contentType,
                        durationMs: Date.now() - sendStartedAt,
                        errName: error instanceof Error ? error.name : typeof error,
                        errCode: error && typeof error === 'object' ? error.code : undefined,
                    },
                    'sendMessage error',
                );
            }
            throw error;
        } finally {
            clearTimeout(timer);
        }
    }

    function validateStatusMentions(jid, targets) {
        if (!isJidStatusBroadcast(jid)) {
            throw new BotError('status-mentions-destination', 'status mentions are only valid for status@broadcast');
        }
        if (!Array.isArray(targets) || targets.length === 0) {
            throw new BotError('status-mentions-empty', 'status mentions require at least one target');
        }
        if (targets.length > MAX_STATUS_MENTIONS) {
            throw new BotError('status-mentions-count', 'status mentions allow at most 5 targets');
        }
        for (const target of targets) {
            if (!isJidGroup(target) && !isPnJid(target) && !isLidUser(target)) {
                throw new BotError('status-mentions-target', `invalid status mention target: ${target}`);
            }
        }
    }


    function persist(message) {
        if (!store || !message?.key?.id) {
            return;
        }
        try {
            store.putMessage(message);
            flushOrphanAddons(store, { suki, store }).catch(() => {});
        } catch (error) {
            log.warn({ err: error }, 'failed to store sent message');
        }
    }

    async function send(jid, content, options = {}) {
        const { statusMentions, ...baileysOptions } = options;
        if (statusMentions !== undefined) {
            validateStatusMentions(jid, statusMentions);
            baileysOptions.statusMentions = [...statusMentions];
            // Mentions alone do not restrict the status audience;
            // statusJidList keeps the old mentioned-only audience
            // unless the caller named its own list.
            const audience = statusMentions.filter((target) => !isJidGroup(target));
            if (audience.length > 0) {
                baileysOptions.statusJidList ??= audience;
            }
        }
        if (isJidNewsletter(jid) && baileysOptions.ephemeralExpiration) {
            throw new BotError('newsletter-ephemeral', 'newsletter posts do not support ephemeral wrapping');
        }
        if (baileysOptions.groupStatus && !isJidGroup(jid)) {
            throw new BotError('group-status-destination', 'group statuses can only be sent to a group');
        }
        // Paired HD preparation starts immediately so album
        // children resize in parallel, while the queue slot is
        // reserved synchronously in initiation order; the pair
        // itself is one slot so parent and child stay adjacent.
        const pairPromise = prepareLimited(jid, content, { ...baileysOptions, logger: log });
        return enqueue(jid, async () => {
            const pair = await pairPromise;
            if (!pair) {
                return rawSend(jid, content, baileysOptions);
            }
            const parent = await rawSend(jid, pair.parent, baileysOptions);
            const parentKey = parent?.key;
            if (parentKey) {
                const { quoted, ...childOptions } = baileysOptions;
                try {
                    await rawSend(jid, {
                        ...pair.child,
                        association: { type: 'HD', parent: parentKey },
                    }, childOptions);
                } catch (error) {
                    log.warn({ jid, err: error }, 'paired HD child failed; SD parent already delivered');
                }
            }
            return parent;
        });
    }

    async function rawSend(jid, content, baileysOptions) {
        await senderKeyRotation?.beforeSend(jid, baileysOptions);
        try {
            const result = await timedSendMessage(jid, content, baileysOptions);
            persist(result);
            return result;
        } catch (error) {
            if (!isJidGroup(jid) || !isSenderKeyError(error) || typeof suki.resetGroupSenderKeyMemory !== 'function') {
                throw error;
            }
            log.warn({ jid, err: error }, 'group send failed with a session-like error; refreshing stale sessions, resetting sender-key memory and retrying once');
            try {
                await fetchResendMissingKeys?.forGroup(jid);
            } catch (fetchError) {
                log.warn({ jid, err: fetchError }, 'fetchResendMissingKeys failed; retrying with the stored sessions');
            }
            try {
                await suki.resetGroupSenderKeyMemory(jid);
            } catch (resetError) {
                log.warn({ jid, err: resetError }, 'sender-key memory reset failed; keeping the original send error');
                throw error;
            }
            const result = await timedSendMessage(jid, content, baileysOptions);
            persist(result);
            log.info({ jid }, 'group send recovered after sender-key memory reset');
            return result;
        }
    }

    async function sendInteractive(jid, content, options = {}) {
        const userJid = suki.user?.id;
        if (typeof userJid !== 'string' || userJid === '') {
            throw new BotError('missing-user-jid', 'sendInteractive requires a connected socket user');
        }
        return send(jid, prepareInteractiveContent(content), options);
    }

    async function relay(jid, fragment, options = {}) {
        const keys = Object.keys(fragment ?? {});
        if (keys.length === 0) {
            throw new BotError('empty-relay-fragment', 'relay fragment must carry at least one field');
        }
        for (const key of keys) {
            if (!fragmentSet.has(key)) {
                throw new BotError('unknown-relay-key', `unknown relay fragment key: ${key}`);
            }
        }
        return enqueue(jid, () => suki.relayMessage(jid, fragment, options));
    }

    async function edit(jid, original, content, options = {}) {
        if (!original?.key?.id) {
            throw new BotError('edit-missing-key', 'edit requires the original message key');
        }
        if (content && typeof content === 'object' && 'delete' in content) {
            throw new BotError('edit-delete-conflict', 'edit content must not carry a delete');
        }
        const timestamp = messageTimestampSeconds(original);
        if (timestamp === undefined) {
            throw new BotError('edit-missing-timestamp', 'edit requires the original message timestamp');
        }
        // Baileys defines the 1200-second window but does not enforce
        // it on the send-side edit wrap, so the adapter enforces it.
        if (Date.now() / 1000 - timestamp > EDIT_WINDOW_SECONDS) {
            throw new BotError('edit-window-expired', 'the 1200-second edit window has passed');
        }
        return enqueue(jid, () => timedSendMessage(jid, { ...content, edit: original.key }, options));
    }

    function groupStatusOptions(options) {
        return options?.groupStatus === undefined ? {} : { groupStatus: options.groupStatus };
    }

    async function deleteMessage(jid, key, options = {}) {
        if (!key?.id) {
            throw new BotError('delete-missing-key', 'delete requires a message key');
        }
        return enqueue(jid, () => timedSendMessage(jid, { delete: key }, groupStatusOptions(options)));
    }

    async function react(jid, key, text, options = {}) {
        if (!key?.id) {
            throw new BotError('react-missing-key', 'react requires a message key');
        }
        if (typeof text !== 'string') {
            throw new BotError('react-text', 'react text must be a string; empty text removes the reaction');
        }
        return enqueue(jid, () => timedSendMessage(jid, { react: { text, key } }, groupStatusOptions(options)));
    }

    async function pin(jid, key, type, time) {
        if (!key?.id) {
            throw new BotError('pin-missing-key', 'pin requires a message key');
        }
        const pinType = proto.PinInChat.Type;
        if (type !== pinType.PIN_FOR_ALL && type !== pinType.UNPIN_FOR_ALL) {
            throw new BotError('pin-type', 'pin type must be PIN_FOR_ALL or UNPIN_FOR_ALL');
        }
        if (type === pinType.PIN_FOR_ALL && !PIN_DURATIONS.has(time)) {
            throw new BotError('pin-duration', 'pin duration must be 86400, 604800, or 2592000 seconds');
        }
        return enqueue(jid, () => timedSendMessage(jid, buildPinContent(key, type, time)));
    }

    return {
        send,
        sendInteractive,
        relay,
        edit,
        deleteMessage,
        react,
        pin,
        fragmentFields: Object.freeze([...fragmentFields]),
    };
}

function noop() {}

/**
 * Read the quoted message's text directly from the stanza. The
 * outer and quoted payloads are unwrapped with Baileys' own
 * helpers, up to the nesting Baileys itself unwraps. There is no
 * text cache: the stanza is always present.
 *
 * @param {import('@whiskeysockets/baileys').WAMessage} message - The incoming message.
 * @returns {string | undefined} The quoted text, or undefined when there is no quoted text.
 */
export function readQuotedText(message) {
    const normalized = normalizeMessageContent(message?.message);
    const type = getContentType(normalized);
    if (!type) {
        return undefined;
    }
    const quoted = normalized?.[type]?.contextInfo?.quotedMessage;
    if (!quoted) {
        return undefined;
    }
    const inner = extractMessageContent(quoted);
    const innerType = getContentType(inner);
    if (!innerType) {
        return undefined;
    }
    const body = inner[innerType];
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
    return undefined;
}
