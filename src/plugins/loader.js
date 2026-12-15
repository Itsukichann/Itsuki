/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { readdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BotError, reportError } from '../lib/errors.js';

const DEFAULT_COMMANDS_DIR = fileURLToPath(new URL('../commands/', import.meta.url));
const MAX_DETAIL_CHARS = 200;

function errorDetail(error) {
    const line = String(error?.message ?? error ?? '').split(/\r?\n/, 1)[0].trim();
    return line.length > MAX_DETAIL_CHARS ? `${line.slice(0, MAX_DETAIL_CHARS)}…` : line;
}

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function flagError(field, expected) {
    return `${field} must be ${expected}`;
}

function validateFeature(candidate) {
    if (!isRecord(candidate)) {
        return 'default export must be an object';
    }
    if (typeof candidate.name !== 'string' || candidate.name.length === 0) {
        return 'name must be a non-empty string';
    }
    if (typeof candidate.run !== 'function') {
        return 'run must be a function';
    }
    if (candidate.aliases !== undefined) {
        if (!Array.isArray(candidate.aliases)
            || candidate.aliases.some((alias) => typeof alias !== 'string' || alias.length === 0)) {
            return flagError('aliases', 'an array of non-empty strings');
        }
    }
    if (candidate.description !== undefined && typeof candidate.description !== 'string') {
        return flagError('description', 'a string');
    }
    if (candidate.category !== undefined
        && (typeof candidate.category !== 'string' || candidate.category === '')) {
        return flagError('category', 'a non-empty string');
    }
    for (const flag of ['owner', 'admin', 'groupOnly']) {
        if (candidate[flag] !== undefined && typeof candidate[flag] !== 'boolean') {
            return flagError(flag, 'a boolean');
        }
    }
    if (candidate.cooldown !== undefined
        && (typeof candidate.cooldown !== 'number'
            || !Number.isFinite(candidate.cooldown)
            || candidate.cooldown < 0)) {
        return flagError('cooldown', 'a finite number of milliseconds >= 0');
    }
    return undefined;
}

async function collectFiles(directory, files) {
    let entries;
    try {
        entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
        if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
            return 'missing';
        }
        throw error;
    }
    for (const entry of entries) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
            const result = await collectFiles(path, files);
            if (result === 'missing') {
                continue;
            }
        } else if (entry.isFile() && extname(entry.name) === '.js') {
            files.push(path);
        }
    }
    return 'ok';
}

/**
 * @typedef {object} FeatureRegistryOptions
 * @property {import('pino').Logger} logger
 * @property {string[]} [directories] - Plugin directories to scan; defaults to the bundled commands directory.
 */

/**
 * @typedef {object} FeatureDefinition
 * @property {string} name
 * @property {string[]} [aliases]
 * @property {string} [description]
 * @property {string} [category]
 * @property {boolean} [owner]
 * @property {boolean} [admin]
 * @property {boolean} [groupOnly]
 * @property {number} [cooldown]
 * @property {(m: import('../core/context.js').MessageContext, opts: { suki: import('@whiskeysockets/baileys').WASocket, prefix: string, command: string, args: string[], text: string, features: FeatureRegistry, store: import('../store/index.js').StoreHandle, reloadPlugins?: () => Promise<{ features: number, handlers: number, failures: FeatureFailure[] }>, calls?: import('../core/calls.js').CallsHandle | null }) => Promise<void> | void} run
 */

/**
 * @typedef {object} FeatureFailure
 * @property {string} file - Plugin file that failed to load.
 * @property {string} reason - 'import', 'validation', or the validation message.
 * @property {string} [detail] - First line of the import error, when the failure is an import error.
 */

/**
 * @typedef {object} FeatureRegistry
 * @property {() => Promise<void>} loadFeatures - Scan, import, validate, and register, replacing the previous contents; calling it again reloads from disk.
 * @property {() => void} unloadFeatures - Clear the registry.
 * @property {(nameOrAlias: string) => FeatureDefinition | undefined} getFeature - Lookup by name, then alias.
 * @property {() => FeatureDefinition[]} listFeatures - Registered features in registration order.
 * @property {() => FeatureFailure[]} listFailures - Files that failed to load, in load order.
 */

/**
 * Create the plugin registry. Loading is repeatable: every
 * `loadFeatures` call rebuilds the registry from disk and
 * replaces the previous contents, so a reload picks up added,
 * edited, and deleted files. Imports are cache-busted per load,
 * so an edited file re-executes instead of returning the cached
 * module. The previous contents keep serving until the new scan
 * completes; a failed scan leaves them in place.
 *
 * @param {FeatureRegistryOptions} options - Logger and directories to scan.
 * @returns {FeatureRegistry} The registry handle.
 */
export function createFeatureRegistry(options) {
    const { logger } = options;
    if (!logger) {
        throw new BotError('missing-logger', 'createFeatureRegistry requires a logger');
    }
    const directories = (options.directories ?? [DEFAULT_COMMANDS_DIR])
        .map((directory) => resolve(directory));

    const log = logger.child({ module: 'loader' });
    const byName = new Map();
    const byAlias = new Map();
    const failures = [];
    let loadEpoch = 0;

    function register(feature, file, target) {
        if (target.byName.has(feature.name) || target.byAlias.has(feature.name)) {
            log.warn({ file, name: feature.name }, 'duplicate feature name; first registration wins');
            return;
        }
        target.byName.set(feature.name, feature);
        for (const alias of feature.aliases ?? []) {
            if (target.byName.has(alias) || target.byAlias.has(alias)) {
                log.warn({ file, alias, name: feature.name }, 'duplicate feature alias; alias skipped');
                continue;
            }
            target.byAlias.set(alias, feature);
        }
    }

    async function loadFile(file, epoch, target, targetFailures) {
        let mod;
        try {
            mod = await import(`${pathToFileURL(file).href}?v=${epoch}`);
        } catch (error) {
            targetFailures.push({ file, reason: 'import', detail: errorDetail(error) });
            reportError(log, 'plugin file failed to import; skipped', { module: 'loader', file }, error);
            return;
        }
        const problem = validateFeature(mod?.default);
        if (problem) {
            targetFailures.push({ file, reason: problem });
            log.error({ file, reason: problem }, 'plugin file failed validation; skipped');
            return;
        }
        register(mod.default, file, target);
    }

    async function loadFeatures() {
        loadEpoch += 1;
        const epoch = loadEpoch;
        const nextByName = new Map();
        const nextByAlias = new Map();
        const nextFailures = [];
        const files = [];
        let scanFailed = false;
        for (const directory of directories) {
            let result;
            try {
                result = await collectFiles(directory, files);
            } catch (error) {
                scanFailed = true;
                nextFailures.push({ file: directory, reason: 'scan', detail: errorDetail(error) });
                reportError(log, 'plugin directory could not be read; skipped', { module: 'loader', directory }, error);
                continue;
            }
            if (result === 'missing') {
                log.info({ directory }, 'plugin directory does not exist; empty registry for it');
            }
        }
        if (scanFailed && byName.size > 0) {
            failures.length = 0;
            failures.push(...nextFailures);
            log.error({ failures: failures.length }, 'plugin scan failed; keeping previous registry');
            return;
        }
        files.sort();
        for (const file of files) {
            await loadFile(file, epoch, { byName: nextByName, byAlias: nextByAlias }, nextFailures);
        }
        byName.clear();
        byAlias.clear();
        for (const [name, feature] of nextByName) {
            byName.set(name, feature);
        }
        for (const [alias, feature] of nextByAlias) {
            byAlias.set(alias, feature);
        }
        failures.length = 0;
        failures.push(...nextFailures);
        log.info({ count: byName.size, failures: failures.length, directories }, 'features loaded');
    }

    function unloadFeatures() {
        byName.clear();
        byAlias.clear();
        failures.length = 0;
    }

    function getFeature(nameOrAlias) {
        return byName.get(nameOrAlias) ?? byAlias.get(nameOrAlias);
    }

    function listFeatures() {
        return [...byName.values()];
    }

    function listFailures() {
        return failures.map((failure) => ({ ...failure }));
    }

    return { loadFeatures, unloadFeatures, getFeature, listFeatures, listFailures };
}
