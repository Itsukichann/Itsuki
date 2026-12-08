import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { createLogger } from './src/lib/logger.js';
import { createAuthState } from './src/auth.js';
import { createConnection } from './src/connection.js';
import { createEventConsumer } from './src/events.js';
import { openStore } from './src/store/index.js';
import { createSendAdapter } from './src/send.js';
import { createMediaAdapter } from './src/media.js';
import { createFeatureRegistry } from './src/plugins/loader.js';
import { createRouter } from './src/router.js';
import { checkAfkMention } from './src/commands/general/afk.js';

const DEFAULT_CONFIG = {
    botName: 'Itsuki',
    logLevel: 'info',
    prefixes: ['.'],
    mainPrefix: '.',
    staff: { owners: [], admins: [] },
    auth: {
        method: 'pairing',
        pairingNumber: '',
        customCode: '',
        useCustomCode: false,
    },
    toggles: {},
    sticker: {},
    antiSpam: {},
    messages: {},
};

async function loadConfig() {
    try {
        const mod = await import('./config.js');
        return { config: { ...DEFAULT_CONFIG, ...(mod.default ?? {}) }, usedDefaults: false };
    } catch (error) {
        if (error.code === 'ERR_MODULE_NOT_FOUND') {
            return { config: DEFAULT_CONFIG, usedDefaults: true };
        }
        throw error;
    }
}

if (typeof process.loadEnvFile === 'function' && existsSync('.env')) {
    process.loadEnvFile();
}

const { config, usedDefaults } = await loadConfig();
const logger = createLogger(config.logLevel);

if (usedDefaults) {
    logger.warn('config.js not found; using built-in defaults');
}

logger.info({ bot: config.botName }, 'Itsuki starting');

let shuttingDown = false;
let connection = null;
let auth = null;
let store = null;

async function shutdown(signal) {
    if (shuttingDown) {
        return;
    }
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    if (connection) {
        try {
            await connection.destroy();
        } catch (error) {
            logger.error({ err: error }, 'error destroying socket during shutdown');
        }
    }
    if (store) {
        try {
            store.close();
        } catch (error) {
            logger.error({ err: error }, 'error closing store during shutdown');
        }
    }
    if (auth) {
        try {
            await auth.close();
        } catch (error) {
            logger.error({ err: error }, 'error closing auth state during shutdown');
        }
    }
    // Flush the async pretty transport, but never block shutdown on it.
    await Promise.race([
        new Promise((resolve) => logger.flush(resolve)),
        new Promise((resolve) => setTimeout(resolve, 2000)),
    ]);
    process.exit(0);
}

await mkdir('session', { recursive: true });
auth = await createAuthState({ dbPath: 'session/auth.sqlite', logger: logger.child({ module: 'auth' }) });
store = openStore({
    dbPath: 'session/store.sqlite',
    logger: logger.child({ module: 'store' }),
    maxMessagesPerChat: config.messages?.retentionMaxPerChat ?? 200,
    maxMessageAgeDays: config.messages?.retentionMaxAgeDays ?? 30,
    groupMetadataTtlMs: config.messages?.groupMetadataTtlMs ?? 5 * 60 * 1000,
    includeUsersTable: true,
});
connection = createConnection({
    auth: auth.state,
    getMessage: async (key) => store.getMessage(key),
    cachedGroupMetadata: async (jid) => store.getGroupMetadata(jid),
    logger,
    pairing: {
        method: config.auth.method,
        number: config.auth.pairingNumber,
        customCode: config.auth.customCode,
        useCustomCode: config.auth.useCustomCode,
    },
    browserPreset: config.toggles?.desktopBrowser ? 'desktop' : 'chrome',
    markOnlineOnConnect: config.toggles?.markOnlineOnConnect ?? true,
});
// Credential persistence runs before the consolidated batch.
connection.suki.ev.on('creds.update', auth.saveCreds);

const sendAdapter = createSendAdapter({ suki: connection.suki, logger: logger.child({ module: 'send' }) });
const mediaAdapter = createMediaAdapter({ suki: connection.suki, logger: logger.child({ module: 'media' }) });
const features = createFeatureRegistry({ logger: logger.child({ module: 'loader' }) });
await features.loadFeatures();
const router = createRouter({
    suki: connection.suki,
    send: sendAdapter,
    media: mediaAdapter,
    store,
    features,
    logger: logger.child({ module: 'router' }),
    prefixes: config.prefixes,
    mainPrefix: config.mainPrefix,
    staff: config.staff,
    antiSpam: config.antiSpam,
    afkCheck: checkAfkMention,
    fetchGroupMetadata: async (jid) => connection.suki.groupMetadata(jid),
});

const events = createEventConsumer({
    store,
    logger,
    lidMapping: connection.suki.signalRepository.lidMapping,
    handleConnectionUpdate: connection.handleConnectionUpdate,
    routeNotify: router.routeNotify,
});
connection.suki.ev.process(events.handleEvents);
connection.connect().catch((error) => {
    if (!shuttingDown) {
        logger.error({ err: error }, 'connection closed without reconnect');
    }
});
if (auth.state.creds.me?.id) {
    logger.info('connecting with saved credentials');
} else {
    logger.info('waiting for pairing');
}

// Node exits with code 13 when a top-level await is pending and no
// handle keeps the event loop alive, so hold the loop explicitly
// until a shutdown signal resolves the wait.
const keepAlive = setInterval(() => {}, 3_600_000);
const signal = await new Promise((resolve) => {
    process.once('SIGINT', () => resolve('SIGINT'));
    process.once('SIGTERM', () => resolve('SIGTERM'));
});
clearInterval(keepAlive);
await shutdown(signal);
