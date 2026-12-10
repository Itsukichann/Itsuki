import {
    Browsers,
    DEFAULT_CONNECTION_CONFIG,
    DisconnectReason,
    defaultReconnectPolicy,
    makeWASocket,
} from '@whiskeysockets/baileys';
import { BotError, reportError } from '../lib/errors.js';

const MAX_RECONNECT_ATTEMPTS = 10;

const REASON_NAMES = {
    [DisconnectReason.connectionClosed]: 'connectionClosed',
    [DisconnectReason.connectionLost]: 'connectionLost-or-timedOut',
    [DisconnectReason.connectionReplaced]: 'connectionReplaced',
    [DisconnectReason.loggedOut]: 'loggedOut',
    [DisconnectReason.badSession]: 'badSession',
    [DisconnectReason.restartRequired]: 'restartRequired',
    [DisconnectReason.multideviceMismatch]: 'multideviceMismatch',
    [DisconnectReason.forbidden]: 'forbidden',
    [DisconnectReason.unavailableService]: 'unavailableService',
};

const FATAL_STATUS_CODES = new Set([
    DisconnectReason.loggedOut,
    DisconnectReason.forbidden,
    DisconnectReason.connectionReplaced,
    DisconnectReason.multideviceMismatch,
]);

/**
 * @typedef {object} PairingOptions
 * @property {string} [method] - 'pairing', 'qr', or '' for auto.
 * @property {string} [number] - Phone number, digits with country code.
 * @property {string} [customCode] - Custom pairing code when useCustomCode is set.
 * @property {boolean} [useCustomCode]
 */

/**
 * @typedef {object} ConnectionOptions
 * @property {import('@whiskeysockets/baileys').AuthenticationState} auth - Auth state from Stage 3.
 * @property {import('@whiskeysockets/baileys').SocketConfig['getMessage']} getMessage - Own store lookup from Stage 4.
 * @property {import('@whiskeysockets/baileys').SocketConfig['cachedGroupMetadata']} cachedGroupMetadata - Own store lookup from Stage 4.
 * @property {import('pino').Logger} logger
 * @property {PairingOptions} [pairing]
 * @property {'chrome' | 'desktop'} [browserPreset]
 * @property {boolean} [markOnlineOnConnect]
 * @property {boolean} [autoImportGroupHistory] - Import group history bundles addressed to this account; default true.
 * @property {import('@whiskeysockets/baileys').SocketConfig['msgRetryCounterCache']} [msgRetryCounterCache]
 * @property {import('@whiskeysockets/baileys').SocketConfig['recentMessageCache']} [recentMessageCache] - Retry cache sizing; unset means Baileys defaults (256 entries, no TTL).
 * @property {0 | 1 | 2 | 3} [statusSessionMode] - Status session split mode; unset means the Baileys default (1). Invalid values are ignored.
 * @property {(context: import('@whiskeysockets/baileys').ReconnectContext) => void} [onReconnectExhausted]
 * @property {(info: { isNewLogin?: boolean }) => Promise<void> | void} [onOpen] - Runs on every transition to open.
 * @property {(context: { module: string, detail?: string }, error: unknown) => Promise<void> | void} [notifyError] - Owner notice for lifecycle failures; never throws.
 */

/**
 * @typedef {object} ConnectionHandle
 * @property {import('@whiskeysockets/baileys').WASocket} suki - The Baileys socket.
 * @property {() => Promise<void>} connect - Open the connection explicitly.
 * @property {(error?: Error) => Promise<void>} disconnect - Go offline while staying reusable.
 * @property {(error?: Error) => Promise<void>} destroy - Terminal teardown; a new socket must be created after it.
 * @property {() => import('@whiskeysockets/baileys').SocketStatus} getStatus
 * @property {(update: import('@whiskeysockets/baileys').ConnectionState) => Promise<void>} handleConnectionUpdate - Lifecycle transitions, driven by the Stage 6 event consumer.
 */

/**
 * Build the `recentMessageCache` socket option from the `messages`
 * config section, forwarding only the keys the user set so the rest
 * keep Baileys defaults.
 *
 * @param {object} [messages] - The `messages` config section.
 * @param {number} [messages.recentMessageCacheMax]
 * @param {number} [messages.recentMessageCacheTtlMs]
 * @returns {import('@whiskeysockets/baileys').SocketConfig['recentMessageCache'] | undefined}
 */
export function resolveRecentMessageCache(messages) {
    const maxMessages = messages?.recentMessageCacheMax;
    const ttlMs = messages?.recentMessageCacheTtlMs;
    if (maxMessages === undefined && ttlMs === undefined) {
        return undefined;
    }
    return {
        ...(maxMessages === undefined ? {} : { maxMessages }),
        ...(ttlMs === undefined ? {} : { ttlMs }),
    };
}

/**
 * Resolve the status session split mode for the socket.
 *
 * Modes (status_infra_1_1_session_split): 0 = disabled, 1 = receiver,
 * 2 = sender, 3 = forced. Modes 1 and 2 behave the same in Baileys
 * 7.2.0; unset keeps the Baileys default of 1.
 *
 * @param {unknown} value - The configured mode.
 * @returns {0 | 1 | 2 | 3 | undefined} The mode, or undefined when unset or invalid.
 */
export function resolveStatusSessionMode(value) {
    if (value === undefined) {
        return undefined;
    }
    if (Number.isInteger(value) && value >= 0 && value <= 3) {
        return value;
    }
    return undefined;
}

/**
 * Create the socket with the explicit lifecycle. The socket is not
 * connected until `connect()` is called on the returned handle.
 *
 * @param {ConnectionOptions} options - Injected dependencies and knobs.
 * @returns {ConnectionHandle} The socket and its lifecycle functions.
 */
export function createConnection(options) {
    const {
        auth,
        getMessage,
        cachedGroupMetadata,
        logger,
        browserPreset = 'chrome',
        markOnlineOnConnect = true,
        autoImportGroupHistory = true,
        msgRetryCounterCache,
        recentMessageCache,
        statusSessionMode: configuredStatusSessionMode,
        onReconnectExhausted,
        onOpen,
        notifyError,
    } = options;
    const pairingMethod = options.pairing?.method ?? '';
    const pairingNumberRaw = options.pairing?.number ?? '';
    const pairingCustomCode = options.pairing?.customCode ?? '';
    const pairingUseCustomCode = options.pairing?.useCustomCode ?? false;

    if (!auth) {
        throw new BotError('missing-auth', 'createConnection requires an auth state');
    }
    if (typeof getMessage !== 'function') {
        throw new BotError('missing-get-message', 'createConnection requires a getMessage lookup');
    }
    if (typeof cachedGroupMetadata !== 'function') {
        throw new BotError('missing-group-metadata', 'createConnection requires a cachedGroupMetadata lookup');
    }

    const log = logger.child({ module: 'connection' });

    const statusSessionMode = resolveStatusSessionMode(configuredStatusSessionMode);
    if (configuredStatusSessionMode !== undefined && statusSessionMode === undefined) {
        log.warn({ statusSessionMode: configuredStatusSessionMode }, 'invalid status session mode; keeping the Baileys default');
    }

    const reconnect = (context) => {
        if (context.attempt > MAX_RECONNECT_ATTEMPTS) {
            log.error(
                { statusCode: context.statusCode, attempt: context.attempt },
                'reconnect attempt cap reached; stopping, manual restart required',
            );
            onReconnectExhausted?.(context);
            return false;
        }
        const delay = defaultReconnectPolicy(context);
        log.info(
            {
                statusCode: context.statusCode,
                attempt: context.attempt,
                delayMs: delay,
                initiatedBy: context.initiatedBy,
                isLoggedIn: context.isLoggedIn,
            },
            'reconnect decision',
        );
        return delay;
    };

    const suki = makeWASocket({
        auth,
        autoConnect: false,
        autoImportGroupHistory,
        version: DEFAULT_CONNECTION_CONFIG.version,
        getMessage,
        cachedGroupMetadata,
        logger,
        connectTimeoutMs: 15_000,
        defaultQueryTimeoutMs: 30_000,
        browser: browserPreset === 'desktop' ? Browsers.macOS('Desktop') : Browsers.macOS('Chrome'),
        markOnlineOnConnect,
        maxMsgRetryCount: 5,
        msgRetryCounterCache,
        recentMessageCache,
        ...(statusSessionMode === undefined ? {} : { getStatusSessionMode: () => statusSessionMode }),
        reconnect,
    });

    log.info({ version: DEFAULT_CONNECTION_CONFIG.version }, 'socket created');

    let pairingRequested = false;
    let pairingFailed = false;

    function resolvePairingMethod() {
        if (pairingMethod === 'pairing' || pairingMethod === 'qr') {
            return pairingMethod;
        }
        if (pairingNumber() && !process.stdin.isTTY) {
            return 'pairing';
        }
        return 'qr';
    }

    function pairingNumber() {
        const digits = pairingNumberRaw.replace(/\D/g, '');
        return digits.length >= 7 ? digits : null;
    }

    async function requestPairing() {
        const number = pairingNumber();
        if (!number) {
            log.error('pairing requested without a usable phone number; falling back to QR');
            return false;
        }
        let code;
        if (pairingUseCustomCode) {
            if (pairingCustomCode.length !== 8) {
                throw new BotError('custom-code-length', 'custom pairing code must be exactly 8 characters');
            }
            code = pairingCustomCode;
        }
        pairingRequested = true;
        try {
            const issued = await suki.requestPairingCode(number, code);
            log.info({ pairingCode: issued }, 'pairing code issued; enter it on the phone');
            return true;
        } catch (error) {
            pairingFailed = true;
            // 7.2.0 restores the previous creds when pairing is refused,
            // which is empty here because pairing only runs with no saved
            // identity; the explicit clear keeps a refused pairing from
            // looking paired. The creds.update emission lets the
            // Stage 3 persistence listener record the cleared state.
            suki.authState.creds.me = undefined;
            suki.authState.creds.pairingCode = undefined;
            suki.ev.emit('creds.update', suki.authState.creds);
            reportError(log, 'pairing code refused; pairing stopped, not retried', { module: 'connection', detail: 'pairing' }, error);
            await notifyError?.({ module: 'connection', detail: 'pairing' }, error);
            return false;
        }
    }

    async function renderQr(qr) {
        try {
            const { default: QRCode } = await import('qrcode');
            const text = await QRCode.toString(qr, { type: 'terminal', small: true });
            process.stdout.write(`${text}\n`);
        } catch (error) {
            log.warn({ err: error, qr }, 'QR render failed; QR code string logged instead');
        }
    }

    async function handleQr(qr) {
        if (
            !pairingFailed
            && resolvePairingMethod() === 'pairing'
            && !pairingRequested
            && !suki.authState.creds.me?.id
            && (await requestPairing())
        ) {
            return;
        }
        await renderQr(qr);
    }

    function logClose(lastDisconnect) {
        const error = lastDisconnect?.error;
        const statusCode = error?.output?.statusCode;
        const reason = statusCode === undefined ? 'unknown' : (REASON_NAMES[statusCode] ?? 'unknown');
        // 408 is shared by timedOut and connectionLost, so the code alone
        // never decides anything here; the policy owns reconnect decisions.
        log.warn({ statusCode, reason, initiatedBy: lastDisconnect?.initiatedBy }, 'connection closed');
        if (statusCode === DisconnectReason.loggedOut) {
            log.error('logged out; recovery is deleting session/auth.sqlite and pairing again, a restart alone is not recovery');
        } else if (statusCode !== undefined && FATAL_STATUS_CODES.has(statusCode)) {
            log.warn({ statusCode, reason }, 'reconnect stopped by policy');
        }
    }

    async function handleConnectionUpdate(update) {
        try {
            if (update.qr) {
                await handleQr(update.qr);
                return;
            }
            if (update.connection === 'open') {
                log.info({ isNewLogin: update.isNewLogin }, 'connection open');
                await onOpen?.({ isNewLogin: update.isNewLogin });
                return;
            }
            if (update.connection === 'close') {
                logClose(update.lastDisconnect);
            }
        } catch (error) {
            reportError(log, 'connection update handler failed', { module: 'connection' }, error);
            await notifyError?.({ module: 'connection' }, error);
        }
    }

    return {
        suki,
        connect: () => suki.connect(),
        disconnect: (error) => suki.disconnect(error),
        destroy: (error) => suki.destroy(error),
        getStatus: () => suki.getStatus(),
        handleConnectionUpdate,
    };
}
