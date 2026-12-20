/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { createLogger } from './src/lib/logger.js';
import { reportError } from './src/lib/errors.js';
import { createAuthState } from './src/core/auth.js';
import { createConnection, resolveRecentMessageCache } from './src/core/connection.js';
import { createCalls } from './src/core/calls.js';
import { createEventConsumer } from './src/core/events.js';
import { openStore } from './src/store/index.js';
import { createSendAdapter } from './src/core/send.js';
import { createMediaAdapter } from './src/lib/media.js';
import { createNotifier } from './src/lib/notify.js';
import { createEagerSessions } from './src/lib/eager-session.js';
import { createSyncdMissingKey } from './src/lib/syncd-missing-key.js';
import { createSyncdKeyShareGuard } from './src/lib/syncd-key-share.js';
import { createSenderKeyRotation } from './src/lib/sender-key-rotation.js';
import { createGuardedGetMessage } from './src/lib/retry-guards.js';
import { createIdentityCutoff } from './src/lib/identity-cutoff.js';
import { createDeviceMaintenance } from './src/lib/device-maintenance.js';
import { createDevicesHashUpdateHandler } from './src/lib/devices-hash-update.js';
import { createTcTokenHarvester } from './src/lib/tc-token-harvest.js';
import { createFetchResendMissingKeys } from './src/lib/fetch-resend-missing-keys.js';
import { retryPendingGroupDeletions } from './src/lib/group-encryption-deletion.js';
import { resolveOwnerJids } from './src/lib/identity.js';
import { getAbProp } from './src/lib/abprops.js';
import { recordPasskeyPrologueObservation } from './src/lib/passkey-probe.js';
import { createSignedPreKeyArchive } from './src/lib/signed-prekey-archive.js';
import { createFeatureRegistry } from './src/plugins/loader.js';
import { createEventRegistry } from './src/plugins/event-loader.js';
import { buildM } from './src/core/context.js';
import { createRouter } from './src/core/router.js';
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
    calls: {},
    sticker: {
        packName: 'Itsukichan',
        author: 'bot♡',
    },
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

let notifier = null;
let eagerSessions = null;
let senderKeyRotationRef = null;
let identityCutoff = null;
const pendingIdentityAlerts = [];
const pendingIdentityEvents = [];

function onIdentityFirstSeen({ id, fingerprint }) {
    if (identityCutoff) {
        identityCutoff.observe(id, fingerprint);
    } else {
        pendingIdentityEvents.push({ kind: 'first-seen', id, fingerprint });
    }
}

function onIdentityChange({ id, fingerprint }) {
    void senderKeyRotationRef?.forgetStatusUser(id);
    void senderKeyRotationRef?.forgetBroadcastUser?.(id);
    if (identityCutoff) {
        identityCutoff.noteChange(id, fingerprint);
    } else {
        pendingIdentityEvents.push({ kind: 'change', id, fingerprint });
    }
    const text = [
        'Kode keamanan berubah.',
        `Kontak: ${id}`,
        `Identity key baru: ${fingerprint}`,
        'Biasanya karena reinstall atau ganti perangkat utama. Verifikasi lewat jalur lain kalau tidak dikenal.',
        'Kontak ini kena identity cutoff: .spr ke dia ditolak sampai kamu terima dengan .idpin accept <nomor>.',
    ].join('\n');
    if (notifier) {
        void notifier.notifyOwner(text);
    } else {
        pendingIdentityAlerts.push(text);
    }
}

process.on('unhandledRejection', (error) => {
    reportError(logger, 'unhandled rejection', { module: 'process' }, error);
    void notifier?.notifyError({ module: 'process' }, error);
});

process.on('uncaughtException', (error) => {
    reportError(logger, 'uncaught exception; exiting', { module: 'process' }, error);
    const notice = notifier ? notifier.notifyError({ module: 'process' }, error) : Promise.resolve();
    Promise.race([
        notice,
        new Promise((resolve) => setTimeout(resolve, 2000)),
    ]).finally(async () => {
        await Promise.race([
            new Promise((resolve) => logger.flush(resolve)),
            new Promise((resolve) => setTimeout(resolve, 2000)),
        ]);
        process.exit(1);
    });
});

logger.info({ bot: config.botName }, 'Itsuki starting');

let shuttingDown = false;
let connection = null;
let auth = null;
let store = null;
let calls = null;

async function shutdown(signal) {
    if (shuttingDown) {
        return;
    }
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    if (calls) {
        try {
            await calls.close();
        } catch (error) {
            reportError(logger, 'error closing calls during shutdown', { module: 'shutdown' }, error);
        }
    }
    if (connection) {
        try {
            await connection.destroy();
        } catch (error) {
            reportError(logger, 'error destroying socket during shutdown', { module: 'shutdown' }, error);
        }
    }
    if (store) {
        try {
            store.close();
        } catch (error) {
            reportError(logger, 'error closing store during shutdown', { module: 'shutdown' }, error);
        }
    }
    if (auth) {
        try {
            await auth.close();
        } catch (error) {
            reportError(logger, 'error closing auth state during shutdown', { module: 'shutdown' }, error);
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
const syncdMissingKey = createSyncdMissingKey({
    logger,
    enabled: config.toggles?.syncdMissingKeyRequest ?? true,
});
const syncdKeyShareGuard = createSyncdKeyShareGuard({
    logger,
    enabled: config.toggles?.syncdKeyShareGuard ?? true,
});
auth = await createAuthState({
    dbPath: 'session/auth.sqlite',
    logger: logger.child({ module: 'auth' }),
    onIdentityChange,
    onIdentityFirstSeen,
    syncdMissingKey,
    syncdKeyShareGuard,
});
store = openStore({
    dbPath: 'session/store.sqlite',
    logger: logger.child({ module: 'store' }),
    maxMessagesPerChat: config.messages?.retentionMaxPerChat ?? 200,
    maxMessageAgeDays: config.messages?.retentionMaxAgeDays ?? 30,
    groupMetadataTtlMs: config.messages?.groupMetadataTtlMs ?? 5 * 60 * 1000,
    includeUsersTable: true,
});
syncdKeyShareGuard.attachStore(store);
identityCutoff = createIdentityCutoff({ store, logger });
const spkArchive = createSignedPreKeyArchive({ store, creds: auth.state.creds, logger });
for (const event of pendingIdentityEvents.splice(0)) {
    if (event.kind === 'change') {
        identityCutoff.noteChange(event.id, event.fingerprint);
    } else {
        identityCutoff.observe(event.id, event.fingerprint);
    }
}
connection = createConnection({
    auth: auth.state,
    getMessage: createGuardedGetMessage({ store, logger }),
    cachedGroupMetadata: async (jid) => store.getGroupMetadata(jid),
    logger,
    pairing: {
        method: config.auth.method,
        number: config.auth.pairingNumber,
        customCode: config.auth.customCode,
        useCustomCode: config.auth.useCustomCode,
    },
    markOnlineOnConnect: config.toggles?.markOnlineOnConnect ?? true,
    autoImportGroupHistory: config.toggles?.autoImportGroupHistory ?? true,
    statusSessionMode: config.toggles?.statusSessionMode,
    recentMessageCache: resolveRecentMessageCache(config.messages),
    onOpen: (info) => {
        notifier?.markOpen(info);
        eagerSessions?.warm(resolveOwnerJids(config.staff?.owners));
        syncdMissingKey.markOpen();
        retryPendingGroupDeletions({ suki: connection.suki, store, logger })
            .catch((error) => logger.warn({ err: error }, 'pending group encryption deletion retry failed'));
        // Reporting token version/hybrid follow AB props like WA Web;
        // the patched Baileys reporting-utils reads this at send time.
        Promise.all([
            getAbProp(connection.suki, 'rt_sender_reporting_token_version'),
            getAbProp(connection.suki, 'rt_sender_v3_hybrid_mode'),
        ]).then(([version, hybrid]) => {
            const parsed = Number.parseInt(version, 10);
            globalThis.__itsukiReportingToken = {
                version: Number.isInteger(parsed) ? parsed : 2,
                hybrid: hybrid === '1' || hybrid === 'true',
            };
            logger.info({ module: 'reporting-token', ...globalThis.__itsukiReportingToken }, 'reporting token AB state loaded');
        }).catch((error) => logger.warn({ err: error }, 'could not load reporting token AB state'));
    },
    onReconnectExhausted: (context) => {
        logger.error({ statusCode: context?.statusCode, attempt: context?.attempt },
            'reconnect exhausted; exiting so the process manager restarts fresh');
        process.exit(1);
    },
    notifyError: (context, error) => notifier?.notifyError(context, error),
});
// Credential persistence runs before the consolidated batch.
connection.suki.ev.on('creds.update', auth.saveCreds);
connection.suki.ev.on('creds.update', () => spkArchive.seen());

const devicesHashUpdate = createDevicesHashUpdateHandler({
    suki: connection.suki,
    keys: auth.state.keys,
    store,
    logger,
    enabled: config.toggles?.devicesHashUpdate ?? true,
});
const tcTokenHarvester = createTcTokenHarvester({
    suki: connection.suki,
    logger,
    enabled: config.toggles?.tcTokenHarvest ?? true,
});

// Capture every raw incoming stanza for protocol debugging: new
// message types and additional nodes are only visible at this layer.
connection.suki.ws.on('frame', (frame) => {
    try {
        if (frame && typeof frame === 'object' && !(frame instanceof Uint8Array)) {
            recordPasskeyPrologueObservation(store, frame);
            store.putRawStanza(frame);
            devicesHashUpdate.handleFrame(frame).catch((error) => {
                logger.warn({ err: error?.message }, 'hash-only devices update handling failed');
            });
            tcTokenHarvester.handleFrame(frame).catch((error) => {
                logger.warn({ err: error?.message }, 'sender tctoken harvest failed');
            });
        }
    } catch {
        // Capture is best-effort; never disturb the connection.
    }
});
connection.suki.ws.on('frame-out', (frame) => {
    try {
        if (frame && typeof frame === 'object') {
            store.putRawStanza({ ...frame, attrs: { ...frame.attrs, _direction: 'out' } });
        }
    } catch {
        // Capture is best-effort; never disturb the connection.
    }
});


syncdMissingKey.attach(connection.suki);
eagerSessions = createEagerSessions({
    suki: connection.suki,
    logger,
    enabled: config.toggles?.eagerSessions ?? true,
});
const senderKeyRotation = createSenderKeyRotation({
    suki: connection.suki,
    keys: auth.state.keys,
    store,
    logger,
    enabled: config.toggles?.senderKeyRotation ?? true,
});
senderKeyRotationRef = senderKeyRotation;
const fetchResendMissingKeys = createFetchResendMissingKeys({
    suki: connection.suki,
    store,
    logger,
    enabled: config.toggles?.fetchResendMissingKeys ?? true,
});
const sendAdapter = createSendAdapter({ suki: connection.suki, logger: logger.child({ module: 'send' }), store, senderKeyRotation, fetchResendMissingKeys });
const mediaAdapter = createMediaAdapter({ suki: connection.suki, logger: logger.child({ module: 'media' }) });
const features = createFeatureRegistry({ logger: logger.child({ module: 'loader' }) });
await features.loadFeatures();
const eventHandlers = createEventRegistry({ logger: logger.child({ module: 'event-loader' }) });
await eventHandlers.loadEvents();
let reloadInFlight;
async function reloadPlugins() {
    if (reloadInFlight) {
        return reloadInFlight;
    }
    reloadInFlight = (async () => {
        await features.loadFeatures();
        await eventHandlers.loadEvents();
        return {
            features: features.listFeatures().length,
            handlers: eventHandlers.listEvents()
                .reduce((count, event) => count + eventHandlers.listHandlers(event).length, 0),
            failures: [...features.listFailures(), ...eventHandlers.listFailures()],
        };
    })();
    try {
        return await reloadInFlight;
    } finally {
        reloadInFlight = undefined;
    }
}
notifier = createNotifier({
    send: sendAdapter,
    ownerJids: resolveOwnerJids(config.staff?.owners),
    logger,
    botName: config.botName,
    getFeatures: () => ({
        count: features.listFeatures().length,
        failures: [...features.listFailures(), ...eventHandlers.listFailures()],
    }),
});
for (const text of pendingIdentityAlerts.splice(0)) {
    void notifier.notifyOwner(text);
}
createDeviceMaintenance({
    suki: connection.suki,
    keys: auth.state.keys,
    store,
    logger,
    notify: (text) => notifier.notifyOwner(text),
    enabled: config.toggles?.deviceMaintenance ?? true,
}).attach();
if (config.toggles?.calls === true) {
    try {
        calls = await createCalls({
            suki: connection.suki,
            send: sendAdapter,
            ownerJids: resolveOwnerJids(config.staff?.owners),
            staff: config.staff,
            logger,
            notifyError: (context, error) => notifier.notifyError(context, error),
            settings: config.calls,
        });
        logger.info('calls enabled');
    } catch (error) {
        reportError(logger, 'calls could not be created; continuing without VoIP', { module: 'calls' }, error);
        void notifier.notifyError({ module: 'calls' }, error);
    }
}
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
    sticker: config.sticker,
    antiSpam: config.antiSpam,
    afkCheck: checkAfkMention,
    notifyError: (context, error) => notifier.notifyError(context, error),
    fetchGroupMetadata: async (jid) => connection.suki.groupMetadata(jid),
    reloadPlugins,
    calls,
    senderKeyRotation,
});

const events = createEventConsumer({
    store,
    logger,
    lidMapping: connection.suki.signalRepository.lidMapping,
    handleConnectionUpdate: connection.handleConnectionUpdate,
    routeNotify: router.routeNotify,
    notifyError: (context, error) => notifier.notifyError(context, error),
    eventHandlers,
    suki: connection.suki,
    features,
    staff: config.staff,
    autoShareGroupHistory: config.toggles?.autoShareGroupHistory ?? true,
    eagerSessions,
    senderKeyRotation,
    buildMessage: (message, sender) => buildM({ message, sender, send: sendAdapter, media: mediaAdapter }),
});
connection.suki.ev.process(events.handleEvents);
connection.connect().catch((error) => {
    if (!shuttingDown) {
        reportError(logger, 'connection closed without reconnect', { module: 'connection' }, error);
        void notifier.notifyError({ module: 'connection' }, error);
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
