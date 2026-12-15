/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { readdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BotError, reportError } from '../lib/errors.js';

const DEFAULT_EVENTS_DIR = fileURLToPath(new URL('../events/', import.meta.url));

// Event keys of Baileys 7.2.0 BaileysEventMap (lib/Types/Events.d.ts).
const KNOWN_EVENTS = new Set([
    'blocklist.set',
    'blocklist.update',
    'call',
    'chats.delete',
    'chats.lock',
    'chats.update',
    'chats.upsert',
    'connection.update',
    'contacts.update',
    'contacts.upsert',
    'creds.update',
    'group-participants.update',
    'group.join-request',
    'group.member-tag.update',
    'groups.update',
    'groups.upsert',
    'labels.association',
    'labels.edit',
    'lid-mapping.update',
    'message-capping.update',
    'message-receipt.update',
    'messages.delete',
    'messages.media-update',
    'messages.reaction',
    'messages.update',
    'messages.upsert',
    'messaging-history.set',
    'messaging-history.status',
    'newsletter-participants.update',
    'newsletter-settings.update',
    'newsletter.reaction',
    'newsletter.view',
    'presence.update',
    'settings.update',
]);

const RESERVED_EVENTS = new Set(['connection.update', 'creds.update']);

const MAX_DETAIL_CHARS = 200;

function errorDetail(error) {
    const line = String(error?.message ?? error ?? '').split(/\r?\n/, 1)[0].trim();
    return line.length > MAX_DETAIL_CHARS ? `${line.slice(0, MAX_DETAIL_CHARS)}…` : line;
}

/**
 * @typedef {object} EventHandlerContext
 * @property {import('@whiskeysockets/baileys').WASocket} suki
 * @property {import('../store/index.js').StoreHandle} store
 * @property {import('./loader.js').FeatureRegistry} features - Command registry, for handlers that need it.
 * @property {import('pino').Logger} logger
 * @property {object} [staff] - Staff lists from config, for `isOwnerOf`/`isStaffOf` guard checks.
 * @property {string[]} [staff.owners] - Owner entries.
 * @property {string[]} [staff.admins] - Admin entries.
 */

/**
 * @typedef {object} EventHandlerDefinition
 * @property {string} event - Baileys event key, taken from the parent directory name.
 * @property {string} file - Absolute path of the handler file.
 * @property {(payload: unknown, ctx: EventHandlerContext) => Promise<void> | void} run - For `messages.upsert` the payload is the built message context; for other events it is the raw event payload.
 */

/**
 * @typedef {object} EventHandlerFailure
 * @property {string} file - Handler file that failed to load.
 * @property {string} reason - 'import', 'reserved event', 'unknown event', or the handler-shape problem.
 * @property {string} [detail] - First line of the import error, when the failure is an import error.
 */

/**
 * @typedef {object} EventRegistryOptions
 * @property {import('pino').Logger} logger
 * @property {string[]} [directories] - Event directories to scan; defaults to the bundled events directory.
 */

/**
 * @typedef {object} EventRegistry
 * @property {() => Promise<void>} loadEvents - Scan, import, validate, and register, replacing the previous contents; calling it again reloads from disk.
 * @property {() => void} unloadEvents - Clear the registry.
 * @property {(event: string) => EventHandlerDefinition[]} listHandlers - Registered handlers for one event, in load order.
 * @property {() => string[]} listEvents - Event keys with at least one handler, in first-seen order.
 * @property {() => EventHandlerFailure[]} listFailures - Files that failed to load, in load order.
 */

/**
 * Create the event-handler registry. Loading is repeatable:
 * every `loadEvents` call rebuilds the registry from disk and
 * replaces the previous contents, so a reload picks up added,
 * edited, and deleted files. Imports are cache-busted per load,
 * so an edited file re-executes instead of returning the cached
 * module. The previous contents keep serving until the new scan
 * completes; a failed scan leaves them in place.
 *
 * @param {EventRegistryOptions} options - Logger and directories to scan.
 * @returns {EventRegistry} The registry handle.
 */
export function createEventRegistry(options) {
    const { logger } = options;
    if (!logger) {
        throw new BotError('missing-logger', 'createEventRegistry requires a logger');
    }
    const directories = (options.directories ?? [DEFAULT_EVENTS_DIR])
        .map((directory) => resolve(directory));

    const log = logger.child({ module: 'event-loader' });
    const byEvent = new Map();
    const failures = [];
    let loadEpoch = 0;

    function register(handler, target) {
        const handlers = target.get(handler.event) ?? [];
        handlers.push(handler);
        target.set(handler.event, handlers);
    }

    function resolveHandler(mod) {
        if (mod === null || typeof mod !== 'object') {
            return { problem: 'module namespace must be an object' };
        }
        if ('default' in mod) {
            if (typeof mod.default !== 'function') {
                return { problem: 'default export must be a function' };
            }
            return { run: mod.default };
        }
        const named = Object.keys(mod)
            .filter((name) => typeof mod[name] === 'function');
        if (named.length !== 1) {
            return { problem: 'exactly one named function export is required' };
        }
        return { run: mod[named[0]] };
    }

    async function loadFile(file, event, epoch, target, targetFailures) {
        let mod;
        try {
            mod = await import(`${pathToFileURL(file).href}?v=${epoch}`);
        } catch (error) {
            targetFailures.push({ file, reason: 'import', detail: errorDetail(error) });
            reportError(log, 'event handler file failed to import; skipped', { module: 'event-loader', file }, error);
            return;
        }
        const { run, problem } = resolveHandler(mod);
        if (problem) {
            targetFailures.push({ file, reason: problem });
            log.error({ file, reason: problem }, 'event handler file failed validation; skipped');
            return;
        }
        register({ event, file, run }, target);
    }

    async function loadDirectory(directory, epoch, target, targetFailures) {
        let entries;
        try {
            entries = await readdir(directory, { withFileTypes: true });
        } catch (error) {
            if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
                log.info({ directory }, 'event directory does not exist; empty registry for it');
                return;
            }
            throw error;
        }
        const files = [];
        for (const entry of entries) {
            const path = join(directory, entry.name);
            if (entry.isDirectory()) {
                const event = entry.name;
                if (RESERVED_EVENTS.has(event)) {
                    const reserved = await collectFiles(path);
                    for (const file of reserved) {
                        targetFailures.push({ file, reason: 'reserved event' });
                        log.error({ file, event }, 'event is reserved for the lifecycle; handler skipped');
                    }
                    continue;
                }
                if (!KNOWN_EVENTS.has(event)) {
                    const unknown = await collectFiles(path);
                    for (const file of unknown) {
                        targetFailures.push({ file, reason: 'unknown event' });
                        log.error({ file, event }, 'unknown event; handler skipped');
                    }
                    continue;
                }
                for (const file of await collectFiles(path)) {
                    files.push({ file, event });
                }
            } else if (entry.isFile() && extname(entry.name) === '.js') {
                targetFailures.push({ file: path, reason: 'handler file must live in an event directory' });
                log.error({ file: path }, 'handler file outside an event directory; skipped');
            }
        }
        files.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
        for (const { file, event } of files) {
            await loadFile(file, event, epoch, target, targetFailures);
        }
    }

    async function collectFiles(directory) {
        const found = [];
        let entries;
        try {
            entries = await readdir(directory, { withFileTypes: true });
        } catch (error) {
            if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
                return found;
            }
            throw error;
        }
        for (const entry of entries) {
            if (entry.isFile() && extname(entry.name) === '.js') {
                found.push(join(directory, entry.name));
            }
        }
        return found.sort();
    }

    async function loadEvents() {
        loadEpoch += 1;
        const epoch = loadEpoch;
        const nextByEvent = new Map();
        const nextFailures = [];
        let scanFailed = false;
        for (const directory of directories) {
            try {
                await loadDirectory(directory, epoch, nextByEvent, nextFailures);
            } catch (error) {
                scanFailed = true;
                nextFailures.push({ file: directory, reason: 'scan', detail: errorDetail(error) });
                reportError(log, 'event directory could not be read; skipped', { module: 'event-loader', directory }, error);
            }
        }
        if (scanFailed && byEvent.size > 0) {
            failures.length = 0;
            failures.push(...nextFailures);
            log.error({ failures: failures.length }, 'event scan failed; keeping previous registry');
            return;
        }
        byEvent.clear();
        for (const [event, handlers] of nextByEvent) {
            byEvent.set(event, handlers);
        }
        failures.length = 0;
        failures.push(...nextFailures);
        const counts = {};
        for (const [event, handlers] of byEvent) {
            counts[event] = handlers.length;
        }
        log.info({ counts, failures: failures.length, directories }, 'events loaded');
    }

    function unloadEvents() {
        byEvent.clear();
        failures.length = 0;
    }

    function listHandlers(event) {
        return [...(byEvent.get(event) ?? [])];
    }

    function listEvents() {
        return [...byEvent.keys()];
    }

    function listFailures() {
        return failures.map((failure) => ({ ...failure }));
    }

    return { loadEvents, unloadEvents, listHandlers, listEvents, listFailures };
}
