import { readdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BotError } from '../lib/errors.js';

const DEFAULT_COMMANDS_DIR = fileURLToPath(new URL('../commands/', import.meta.url));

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
    if (candidate.category !== undefined && typeof candidate.category !== 'string') {
        return flagError('category', 'a string');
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
 * @property {(m: import('../context.js').MessageContext, opts: { suki: import('@whiskeysockets/baileys').WASocket, prefix: string, command: string, args: string[], text: string, features: FeatureRegistry, store: import('../store/index.js').StoreHandle }) => Promise<void> | void} run
 */

/**
 * @typedef {object} FeatureRegistry
 * @property {() => Promise<void>} loadFeatures - Scan, import, validate, and register; a missing directory registers nothing.
 * @property {() => void} unloadFeatures - Clear the registry; the shape a future watcher reload calls first.
 * @property {(nameOrAlias: string) => FeatureDefinition | undefined} getFeature - Lookup by name, then alias.
 * @property {() => FeatureDefinition[]} listFeatures - Registered features in registration order.
 */

/**
 * Create the plugin registry. Loading is static: files are read
 * once per `loadFeatures` call, in sorted path order, so the
 * first registration of a name or alias wins deterministically.
 * No file watcher ships; a future watcher calls
 * `unloadFeatures` then `loadFeatures` to reload.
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

    function register(feature, file) {
        if (byName.has(feature.name) || byAlias.has(feature.name)) {
            log.warn({ file, name: feature.name }, 'duplicate feature name; first registration wins');
            return;
        }
        byName.set(feature.name, feature);
        for (const alias of feature.aliases ?? []) {
            if (byName.has(alias) || byAlias.has(alias)) {
                log.warn({ file, alias, name: feature.name }, 'duplicate feature alias; alias skipped');
                continue;
            }
            byAlias.set(alias, feature);
        }
    }

    async function loadFile(file) {
        let mod;
        try {
            mod = await import(pathToFileURL(file).href);
        } catch (error) {
            log.warn({ err: error, file }, 'plugin file failed to import; skipped');
            return;
        }
        const problem = validateFeature(mod?.default);
        if (problem) {
            log.warn({ file, reason: problem }, 'plugin file failed validation; skipped');
            return;
        }
        register(mod.default, file);
    }

    async function loadFeatures() {
        const files = [];
        for (const directory of directories) {
            let result;
            try {
                result = await collectFiles(directory, files);
            } catch (error) {
                log.warn({ err: error, directory }, 'plugin directory could not be read; skipped');
                continue;
            }
            if (result === 'missing') {
                log.info({ directory }, 'plugin directory does not exist; empty registry for it');
            }
        }
        files.sort();
        for (const file of files) {
            await loadFile(file);
        }
        log.info({ count: byName.size, directories }, 'features loaded');
    }

    function unloadFeatures() {
        byName.clear();
        byAlias.clear();
    }

    function getFeature(nameOrAlias) {
        return byName.get(nameOrAlias) ?? byAlias.get(nameOrAlias);
    }

    function listFeatures() {
        return [...byName.values()];
    }

    return { loadFeatures, unloadFeatures, getFeature, listFeatures };
}
