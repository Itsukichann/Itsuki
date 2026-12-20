/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { BotError, reportError } from '../lib/errors.js';
import { resolveSenderKey } from '../lib/identity.js';
import { deferAddon, flushOrphanAddons, parentKnown, registerOrphanReplay } from '../lib/orphan-addons.js';
import { appendPollOption, decryptPollAddOption } from '../lib/poll-add-option.js';
import { recordAddedPollOption } from '../lib/poll-edit.js';

/**
 * @typedef {object} EventConsumerOptions
 * @property {import('../store/index.js').StoreHandle} store - Own store facade; batch writes run inside one transaction.
 * @property {import('pino').Logger} logger
 * @property {import('../lib/identity.js').BaileysLidMapping} [lidMapping] - Baileys mapping store, reached via `suki.signalRepository.lidMapping`.
 * @property {(update: import('@whiskeysockets/baileys').ConnectionState) => Promise<void>} handleConnectionUpdate - Lifecycle transitions from the connection module.
 * @property {(message: import('@whiskeysockets/baileys').WAMessage, sender: { pn?: string, lid?: string }) => Promise<void> | void} [routeNotify] - Router hookup; until the router ships, notify batches are persisted and logged only.
 * @property {(context: { module: string, detail?: string }, error: unknown) => Promise<void> | void} [notifyError] - Owner notice for stage failures; never throws.
 * @property {import('../plugins/event-loader.js').EventRegistry} [eventHandlers] - Auto-load event handlers; absent means no dispatch stage runs.
 * @property {import('@whiskeysockets/baileys').WASocket} [suki] - Socket for handler context; passed through, never placed on `m`.
 * @property {import('../plugins/loader.js').FeatureRegistry} [features] - Command registry for handler context.
 * @property {object} [staff] - Staff lists from config, for handler guard checks.
 * @property {boolean} [autoShareGroupHistory] - Share stored group history with new members; default true.
 * @property {{ warm: (jids: Array<string | undefined>) => void }} [eagerSessions] - Session warmer for senders and new group members.
 * @property {{ markGroupDirty: (groupJid: string) => void }} [senderKeyRotation] - Marks a group for sender-key rotation after a participant removal.
 * @property {(message: import('@whiskeysockets/baileys').WAMessage, sender: { pn?: string, lid?: string }) => import('./context.js').MessageContext} [buildMessage] - Builds the per-message context for `messages.upsert` handlers; required when `eventHandlers` is given.
 */

/**
 * @typedef {object} EventConsumer
 * @property {(events: Partial<import('@whiskeysockets/baileys').BaileysEventMap>) => Promise<void>} handleEvents - The single `ev.process` handler; never throws.
 */

/**
 * Create the single event consumer. Each batch is dispatched in a
 * fixed order: persist, then route, then event-handler dispatch,
 * then connection-state transitions, then history-sync
 * observability. Every stage catches its own errors, so
 * persistence never depends on routing and routing never depends
 * on persistence.
 *
 * @param {EventConsumerOptions} options - Store, logger, mapping source, and lifecycle handler.
 * @returns {EventConsumer} The consumer handle.
 */
export function createEventConsumer(options) {
    const {
        store,
        logger,
        lidMapping,
        handleConnectionUpdate,
        routeNotify,
        notifyError,
        eventHandlers,
        suki,
        features,
        staff,
        autoShareGroupHistory = true,
        buildMessage,
        eagerSessions,
        senderKeyRotation,
    } = options;

    if (!store) {
        throw new BotError('missing-store', 'createEventConsumer requires a store');
    }
    if (typeof handleConnectionUpdate !== 'function') {
        throw new BotError('missing-connection-handler', 'createEventConsumer requires a handleConnectionUpdate function');
    }
    if (eventHandlers !== undefined && typeof buildMessage !== 'function') {
        throw new BotError('missing-message-builder', 'createEventConsumer requires a buildMessage function when eventHandlers is given');
    }

    const log = logger.child({ module: 'events' });
    const resolutionDeps = { store, lidMapping };

    async function emitPollAddOption(message) {
        const result = await decryptPollAddOption(suki, store, message).catch(() => undefined);
        if (!result?.optionName) {
            log.warn({ module: 'poll-add-option', key: message.key }, 'poll add-option could not be decrypted');
            return;
        }
        const emitted = {
            key: message.key,
            message: { conversation: `Opsi poll baru: ${result.optionName}` },
            messageTimestamp: message.messageTimestamp,
            pushName: message.pushName,
        };
        try {
            // Keep the stored poll's option list current so later
            // vote-by-name/number sees the added option.
            appendPollOption(store, result.targetKey, result.optionName, message.messageTimestamp);
            recordAddedPollOption(store, result.targetKey, result.optionName);
            store?.putMessage(emitted);
        } catch {
            // Storing is best-effort; the emit still happens.
        }
        suki?.ev?.emit('messages.upsert', { messages: [emitted], type: 'notify' });
    }

    registerOrphanReplay('poll-add-option', (message) => emitPollAddOption(message));

    function isPollAddOption(message) {
        return Number(message?.message?.secretEncryptedMessage?.secretEncType) === 5;
    }

    async function handlePollAddOption(message) {
        if (!isPollAddOption(message) || message.key?.fromMe === true) {
            return false;
        }
        const parentKey = message.message.secretEncryptedMessage.targetMessageKey;
        if (parentKey?.remoteJid && parentKey?.id && !parentKnown(store, parentKey)) {
            deferAddon(store, {
                kind: 'poll-add-option',
                parentKey,
                dedupeId: message.key?.id ?? '',
                payload: message,
            });
            return true;
        }
        await emitPollAddOption(message);
        return true;
    }

    registerOrphanReplay('comment', (message) => {
        suki?.ev?.emit('messages.upsert', {
            messages: [{ ...message, orphanReplay: true }],
            type: 'notify',
        });
    });

    function deferOrphanComment(message) {
        const parentKey = message?.commentMetadata?.commentParentKey;
        if (!parentKey?.remoteJid || !parentKey?.id || message.orphanReplay === true) {
            return false;
        }
        if (parentKnown(store, parentKey)) {
            return false;
        }
        deferAddon(store, {
            kind: 'comment',
            parentKey,
            dedupeId: message.key?.id ?? '',
            payload: message,
        });
        return true;
    }

    function persist(events) {
        store.transact(() => {
            const history = events['messaging-history.set'];
            if (history) {
                if (history.contacts) {
                    store.upsertContacts(history.contacts);
                }
                if (history.messages) {
                    for (const message of history.messages) {
                        store.putMessage(message);
                    }
                }
                // Buffered history sets drop the mappings; an
                // unbuffered emission preserves them.
                if (history.lidPnMappings) {
                    for (const mapping of history.lidPnMappings) {
                        store.putLidMapping(mapping);
                    }
                }
            }
            if (events['contacts.upsert']) {
                store.upsertContacts(events['contacts.upsert']);
            }
            if (events['contacts.update']) {
                for (const contact of events['contacts.update']) {
                    store.upsertContact(contact);
                }
            }
            const upsert = events['messages.upsert'];
            if (upsert) {
                for (const message of upsert.messages) {
                    store.putMessage(message);
                }
            }
            if (events['lid-mapping.update']) {
                store.putLidMapping(events['lid-mapping.update']);
            }
            if (events['labels.edit']) {
                store.upsertLabel(events['labels.edit']);
            }
            const association = events['labels.association'];
            if (association) {
                store.setLabelAssociation(association.association, association.type);
            }
            if (events['groups.update']) {
                for (const update of events['groups.update']) {
                    if (update.id) {
                        store.invalidateGroupMetadata(update.id);
                    }
                }
            }
            const participants = events['group-participants.update'];
            if (participants) {
                store.invalidateGroupMetadata(participants.id);
                if (participants.action === 'remove') {
                    senderKeyRotation?.markGroupDirty(participants.id);
                }
                if (participants.action === 'add') {
                    eagerSessions?.warm((participants.participants ?? [])
                        .map((participant) => (typeof participant === 'string' ? participant : participant?.id)));
                }
            }
        });
    }

    async function route(events) {
        const upsert = events['messages.upsert'];
        if (!upsert || upsert.type !== 'notify') {
            return;
        }
        if (typeof routeNotify !== 'function') {
            log.debug({ count: upsert.messages.length }, 'notify batch received; no route handler registered');
            return;
        }
        for (const message of upsert.messages) {
            if (deferOrphanComment(message)) {
                continue;
            }
            if (await handlePollAddOption(message)) {
                continue;
            }
            let sender;
            try {
                sender = await resolveSenderKey(message.key, resolutionDeps);
            } catch (error) {
                reportError(log, 'sender resolution failed', { module: 'events', detail: 'routing', key: message?.key }, error);
                continue;
            }
            if (message.key?.fromMe !== true) {
                eagerSessions?.warm([sender?.lid, sender?.pn]);
            }
            await routeNotify(message, sender);
        }
    }

    async function handleConnection(events) {
        const update = events['connection.update'];
        if (update) {
            await handleConnectionUpdate(update);
        }
    }

    async function runHandlers(handlers, payload, event) {
        for (const handler of handlers) {
            try {
                await handler.run(payload, { suki, store, features, logger: log, staff, autoShareGroupHistory });
            } catch (error) {
                reportError(log, 'event handler failed', { module: 'events', detail: 'dispatch', event, file: handler.file }, error);
                await notifyError?.({ module: 'events', detail: event }, error);
            }
        }
    }

    async function dispatch(events) {
        if (eventHandlers === undefined) {
            return;
        }
        for (const [event, payload] of Object.entries(events)) {
            if (event === 'connection.update') {
                continue;
            }
            const handlers = eventHandlers.listHandlers(event);
            if (handlers.length === 0) {
                continue;
            }
            if (event === 'messages.upsert') {
                if (payload?.type !== 'notify') {
                    continue;
                }
                for (const message of payload.messages ?? []) {
                    if (message?.key?.fromMe === true || deferOrphanComment(message) || isPollAddOption(message)) {
                        continue;
                    }
                    let sender;
                    try {
                        sender = await resolveSenderKey(message.key, resolutionDeps);
                    } catch (error) {
                        reportError(log, 'sender resolution failed', { module: 'events', detail: 'dispatch', event, key: message?.key }, error);
                        continue;
                    }
                    let m;
                    try {
                        m = buildMessage(message, sender);
                    } catch (error) {
                        reportError(log, 'event message context failed', { module: 'events', detail: 'dispatch', event }, error);
                        await notifyError?.({ module: 'events', detail: event }, error);
                        continue;
                    }
                    await runHandlers(handlers, m, event);
                }
                continue;
            }
            await runHandlers(handlers, payload, event);
        }
    }

    function observe(events) {
        const status = events['messaging-history.status'];
        if (status) {
            log.debug(
                { syncType: status.syncType, status: status.status, explicit: status.explicit },
                'history sync status',
            );
        }
    }

    async function handleEvents(events) {
        try {
            if (!events || typeof events !== 'object') {
                return;
            }
            try {
                persist(events);
                const replayed = await flushOrphanAddons(store, { suki, store });
                if (replayed > 0) {
                    log.info({ replayed }, 'orphan add-ons replayed');
                }
            } catch (error) {
                reportError(log, 'event persistence failed', { module: 'events', detail: 'persistence' }, error);
                await notifyError?.({ module: 'events', detail: 'persistence' }, error);
            }
            try {
                await route(events);
            } catch (error) {
                reportError(log, 'event routing failed', { module: 'events', detail: 'routing' }, error);
                await notifyError?.({ module: 'events', detail: 'routing' }, error);
            }
            try {
                await dispatch(events);
            } catch (error) {
                reportError(log, 'event dispatch failed', { module: 'events', detail: 'dispatch' }, error);
                await notifyError?.({ module: 'events', detail: 'dispatch' }, error);
            }
            try {
                await handleConnection(events);
            } catch (error) {
                reportError(log, 'connection transition failed', { module: 'events', detail: 'connection' }, error);
                await notifyError?.({ module: 'events', detail: 'connection' }, error);
            }
            try {
                observe(events);
            } catch (error) {
                reportError(log, 'event observation failed', { module: 'events', detail: 'observation' }, error);
            }
        } catch (error) {
            reportError(log, 'event batch failed', { module: 'events' }, error);
            await notifyError?.({ module: 'events' }, error);
        }
    }

    return { handleEvents };
}
