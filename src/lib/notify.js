/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { basename } from 'node:path';
import { BotError } from './errors.js';

const DEFAULT_ERROR_WINDOW_MS = 5 * 60 * 1000;
const MAX_QUEUED_ERRORS = 20;
const MAX_MESSAGE_CHARS = 200;
const MAX_RECENT_SIGNATURES = 100;

function formatWib(date) {
    return new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        dateStyle: 'medium',
        timeStyle: 'medium',
    }).format(date);
}

function firstLine(text) {
    const line = String(text ?? '').split(/\r?\n/, 1)[0].trim();
    return line.length > MAX_MESSAGE_CHARS ? `${line.slice(0, MAX_MESSAGE_CHARS)}…` : line;
}

function errorCode(error) {
    if (error !== null && typeof error === 'object'
        && typeof error.code === 'string' && error.code !== '') {
        return error.code;
    }
    return 'error';
}

/**
 * @typedef {object} NotifierOptions
 * @property {import('../core/send.js').SendAdapter} send - The send funnel.
 * @property {string[]} [ownerJids] - Resolved owner destinations.
 * @property {import('pino').Logger} logger
 * @property {string} [botName]
 * @property {() => { count: number, failures: { file: string, reason: string, detail?: string }[] }} [getFeatures] - Snapshot for the connect notice.
 * @property {number} [errorWindowMs] - Dedupe window per error signature; defaults to 5 minutes.
 */

/**
 * @typedef {object} Notifier
 * @property {(info: { isNewLogin?: boolean }) => Promise<void>} markOpen - Send the connect notice and flush queued errors.
 * @property {(context: { module: string, detail?: string }, error: unknown) => Promise<void>} notifyError - Send a throttled owner notice; queues until the first open.
 * @property {(text: string) => Promise<void>} notifyOwner - Send a plain owner notice; queues until the first open.
 */

/**
 * Create the owner notifier. Error notices are deduplicated per
 * module-plus-code signature inside the window, with repeats
 * counted and reported on the next notice. Notices raised before
 * the first open wait in a bounded queue. Sending never throws:
 * a failed notice is logged and dropped, so the notifier can
 * never feed an error back into the path that raised it.
 *
 * @param {NotifierOptions} options - Send funnel, owners, logger, and feature snapshot.
 * @returns {Notifier} The notifier handle.
 */
export function createNotifier(options) {
    const { send, logger } = options;
    if (!send) {
        throw new BotError('missing-adapter', 'createNotifier requires a send adapter');
    }
    if (!logger) {
        throw new BotError('missing-logger', 'createNotifier requires a logger');
    }
    const botName = options.botName ?? 'Itsuki';
    const ownerJids = [...new Set(options.ownerJids ?? [])];
    const errorWindowMs = typeof options.errorWindowMs === 'number' && options.errorWindowMs > 0
        ? options.errorWindowMs
        : DEFAULT_ERROR_WINDOW_MS;
    const getFeatures = typeof options.getFeatures === 'function'
        ? options.getFeatures
        : () => ({ count: 0, failures: [] });

    const log = logger.child({ module: 'notify' });
    let openCount = 0;
    let isOpen = false;
    const queue = [];
    const recent = new Map();

    async function sendToOwners(text) {
        if (ownerJids.length === 0) {
            log.info('no owners configured; owner notice skipped');
            return false;
        }
        let delivered = false;
        for (const jid of ownerJids) {
            try {
                await send.send(jid, { text });
                delivered = true;
            } catch (error) {
                log.error({ err: error, jid }, 'owner notice failed');
            }
        }
        return delivered;
    }

    function connectText(failures) {
        const lines = [
            `${botName} sudah online.`,
            `Waktu: ${formatWib(new Date())}`,
            `Koneksi ke-${openCount}`,
        ];
        if (failures.length > 0) {
            lines.push(`Plugin gagal dimuat (${failures.length}):`);
            for (const failure of failures) {
                const label = `${basename(failure.file)} (${failure.reason})`;
                lines.push(failure.detail ? `${label}: ${failure.detail}` : label);
            }
        }
        return lines.join('\n');
    }

    function errorText(context, error, suppressed) {
        const lines = [
            `${botName} menemukan error.`,
            `Modul: ${context.module}${context.detail ? ` (${context.detail})` : ''}`,
            `Kode: ${errorCode(error)}`,
            `Pesan: ${firstLine(error?.message ?? String(error))}`,
            `Waktu: ${formatWib(new Date())}`,
        ];
        if (suppressed > 0) {
            lines.push(`+${suppressed} kejadian serupa disembunyikan.`);
        }
        return lines.join('\n');
    }

    async function flushQueue() {
        while (queue.length > 0) {
            const item = queue.shift();
            try {
                await sendToOwners(item.text ?? errorText(item.context, item.error, 0));
            } catch (error) {
                log.error({ err: error }, 'queued owner notice failed; dropped');
            }
        }
    }

    async function notifyOwner(text) {
        try {
            if (!isOpen) {
                if (queue.length >= MAX_QUEUED_ERRORS) {
                    queue.shift();
                    log.warn('queued owner notice dropped; queue full');
                }
                queue.push({ text });
                return;
            }
            await sendToOwners(text);
        } catch (error) {
            log.error({ err: error }, 'owner notice failed');
        }
    }

    async function markOpen(info = {}) {
        openCount += 1;
        isOpen = true;
        try {
            const snapshot = getFeatures();
            const text = info.isNewLogin === true
                ? `${connectText(snapshot.failures)}\nLogin baru.`
                : connectText(snapshot.failures);
            await sendToOwners(text);
        } catch (error) {
            log.error({ err: error }, 'connect notice failed');
        }
        await flushQueue();
    }

    async function notifyError(context, error) {
        try {
            const signature = `${context.module}:${errorCode(error)}`;
            const now = Date.now();
            const entry = recent.get(signature);
            if (entry !== undefined && now - entry.sentAt < errorWindowMs) {
                entry.suppressed += 1;
                return;
            }
            const suppressed = entry?.suppressed ?? 0;
            recent.set(signature, { sentAt: now, suppressed: 0 });
            if (recent.size > MAX_RECENT_SIGNATURES) {
                for (const [key, value] of recent) {
                    if (now - value.sentAt >= errorWindowMs) {
                        recent.delete(key);
                    }
                }
            }
            if (!isOpen) {
                if (queue.length >= MAX_QUEUED_ERRORS) {
                    queue.shift();
                    log.warn({ signature }, 'queued error dropped; queue full');
                }
                queue.push({ context, error });
                return;
            }
            await sendToOwners(errorText(context, error, suppressed));
        } catch (error) {
            log.error({ err: error }, 'owner error notice failed');
        }
    }

    return { markOpen, notifyError, notifyOwner };
}
