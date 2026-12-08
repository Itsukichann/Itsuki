import { BotError } from './lib/errors.js';
import { resolveSenderKey } from './identity.js';

/**
 * @typedef {object} EventConsumerOptions
 * @property {import('./store/index.js').StoreHandle} store - Own store facade; batch writes run inside one transaction.
 * @property {import('pino').Logger} logger
 * @property {import('./identity.js').BaileysLidMapping} [lidMapping] - Baileys mapping store, reached via `suki.signalRepository.lidMapping`.
 * @property {(update: import('@whiskeysockets/baileys').ConnectionState) => Promise<void>} handleConnectionUpdate - Lifecycle transitions from the connection module.
 * @property {(message: import('@whiskeysockets/baileys').WAMessage, sender: { pn?: string, lid?: string }) => Promise<void> | void} [routeNotify] - Router hookup; until the router ships, notify batches are persisted and logged only.
 */

/**
 * @typedef {object} EventConsumer
 * @property {(events: Partial<import('@whiskeysockets/baileys').BaileysEventMap>) => Promise<void>} handleEvents - The single `ev.process` handler; never throws.
 */

/**
 * Create the single event consumer. Each batch is dispatched in a
 * fixed order: persist, then route, then connection-state
 * transitions, then history-sync observability. Every stage
 * catches its own errors, so persistence never depends on
 * routing and routing never depends on persistence.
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
    } = options;

    if (!store) {
        throw new BotError('missing-store', 'createEventConsumer requires a store');
    }
    if (typeof handleConnectionUpdate !== 'function') {
        throw new BotError('missing-connection-handler', 'createEventConsumer requires a handleConnectionUpdate function');
    }

    const log = logger.child({ module: 'events' });
    const resolutionDeps = { store, lidMapping };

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
            const sender = await resolveSenderKey(message.key, resolutionDeps);
            await routeNotify(message, sender);
        }
    }

    async function handleConnection(events) {
        const update = events['connection.update'];
        if (update) {
            await handleConnectionUpdate(update);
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
            } catch (error) {
                log.error({ err: error }, 'event persistence failed');
            }
            try {
                await route(events);
            } catch (error) {
                log.error({ err: error }, 'event routing failed');
            }
            try {
                await handleConnection(events);
            } catch (error) {
                log.error({ err: error }, 'connection transition failed');
            }
            try {
                observe(events);
            } catch (error) {
                log.error({ err: error }, 'event observation failed');
            }
        } catch (error) {
            log.error({ err: error }, 'event batch failed');
        }
    }

    return { handleEvents };
}
