/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { buildM } from './context.js';
import { isOwner, isSameUser, resolveLidToPn } from '../lib/identity.js';
import { BotError, reportError } from '../lib/errors.js';

const DEFAULT_ANTI_SPAM_WINDOW_MS = 10_000;
const DEFAULT_ANTI_SPAM_MAX_COMMANDS = 5;
const SUGGESTION_MAX_DISTANCE = 2;
const ANTI_SPAM_MAP_SWEEP_SIZE = 1000;
const COOLDOWN_MAP_SWEEP_SIZE = 1000;
const COOLDOWN_STAMP_MAX_AGE_MS = 60 * 60 * 1000;

function positiveNumber(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function levenshtein(a, b) {
    let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i += 1) {
        const current = [i];
        for (let j = 1; j <= b.length; j += 1) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
        }
        previous = current;
    }
    return previous[b.length];
}

function safeRead(read) {
    try {
        return read() ?? undefined;
    } catch {
        return undefined;
    }
}

/**
 * @typedef {object} RouterOptions
 * @property {import('@whiskeysockets/baileys').WASocket} suki - The Baileys socket; passed to plugins and hook info, never placed on `m`.
 * @property {import('./send.js').SendAdapter} send - The Stage 7 send funnel.
 * @property {import('../lib/media.js').MediaAdapter} media - The Stage 7 media pipeline.
 * @property {import('../store/index.js').StoreHandle} store - Own store facade; backs the ban check and the metadata cache reads.
 * @property {import('../plugins/loader.js').FeatureRegistry} features - Loaded plugin registry.
 * @property {import('pino').Logger} logger
 * @property {string[]} [prefixes] - Command prefixes from config; the main prefix is tried first.
 * @property {string} [mainPrefix] - First prefix, used to render suggestions.
 * @property {object} [staff] - Staff lists from config.
 * @property {string[]} [staff.owners] - Owner JIDs.
 * @property {object} [sticker] - Sticker section of config; passed to plugins.
 * @property {string} [sticker.packName] - Default sticker pack name.
 * @property {string} [sticker.author] - Default sticker pack publisher.
 * @property {object} [antiSpam] - Anti-spam window; counters live in memory only.
 * @property {number} [antiSpam.windowMs] - Window in milliseconds.
 * @property {number} [antiSpam.maxCommands] - Commands allowed per sender per window.
 * @property {(jid: string) => Promise<import('@whiskeysockets/baileys').GroupMetadata | undefined>} [fetchGroupMetadata] - Live metadata fetch; absent means cache-only reads.
 * @property {(m: import('./context.js').MessageContext, runtime: { suki: import('@whiskeysockets/baileys').WASocket, send: import('./send.js').SendAdapter, media: import('../lib/media.js').MediaAdapter, store: import('../store/index.js').StoreHandle, logger: import('pino').Logger }) => Promise<void> | void} [afkCheck] - Injected AFK hook; absent means no hook runs. Stage 9 supplies it.
 * @property {(context: { module: string, detail?: string }, error: unknown) => Promise<void> | void} [notifyError] - Owner notice for plugin and routing failures; never throws.
 * @property {() => Promise<{ features: number, handlers: number, failures: import('../plugins/loader.js').FeatureFailure[] }>} [reloadPlugins] - Reloads the command and event registries; passed to plugins as `reloadPlugins`.
 * @property {import('./calls.js').CallsHandle | null} [calls] - Calls handle when VoIP is enabled; passed to plugins, null otherwise.
 */

/**
 * @typedef {object} Router
 * @property {(message: import('@whiskeysockets/baileys').WAMessage, sender: import('../lib/identity.js').SenderKey) => Promise<void>} routeNotify - Route one notify message; never throws.
 * @property {(m: import('./context.js').MessageContext, hookName: string, info: object) => Promise<void>} runFeatureHooks - Dormant hook dispatcher; zero hook implementations ship.
 */

/**
 * Create the router. For every notify message the order is:
 * build the context and stop on an empty body, run the injected
 * AFK hook (never stopping routing), parse a prefix, ban, cooldown,
 * anti-spam, flag gates, and the unknown-command suggestion. Execution
 * itself is detached once gates pass, so a slow command never blocks
 * routing of later messages; its errors stay isolated in the task.
 * Flags are enforced here, never by plugins. Gate denials are silent.
 *
 * @param {RouterOptions} options - Socket, adapters, store, registry, and config.
 * @returns {Router} The router handle.
 */
export function createRouter(options) {
    const {
        suki,
        send,
        media,
        store,
        features,
        logger,
        fetchGroupMetadata,
        afkCheck,
        notifyError,
        reloadPlugins,
        calls,
        sticker,
        senderKeyRotation,
    } = options;
    if (!suki) {
        throw new BotError('missing-socket', 'createRouter requires a socket');
    }
    if (!send || !media) {
        throw new BotError('missing-adapter', 'createRouter requires the send and media adapters');
    }
    if (!store) {
        throw new BotError('missing-store', 'createRouter requires a store');
    }
    if (!features || typeof features.getFeature !== 'function' || typeof features.listFeatures !== 'function') {
        throw new BotError('missing-registry', 'createRouter requires a feature registry');
    }
    if (!logger) {
        throw new BotError('missing-logger', 'createRouter requires a logger');
    }

    const log = logger.child({ module: 'router' });
    const staff = options.staff ?? {};
    const configuredPrefixes = [...(options.prefixes ?? [])];
    const mainPrefix = options.mainPrefix ?? configuredPrefixes[0] ?? '.';
    const prefixes = [...new Set([mainPrefix, ...configuredPrefixes])]
        .filter((prefix) => typeof prefix === 'string' && prefix.length > 0);
    if (prefixes.length === 0) {
        prefixes.push('.');
    }
    const prefixesByLength = [...prefixes].sort((a, b) => b.length - a.length);
    const antiSpam = {
        windowMs: positiveNumber(options.antiSpam?.windowMs, DEFAULT_ANTI_SPAM_WINDOW_MS),
        maxCommands: positiveNumber(options.antiSpam?.maxCommands, DEFAULT_ANTI_SPAM_MAX_COMMANDS),
    };

    const cooldownStamps = new Map();
    const antiSpamAttempts = new Map();
    const inFlightRuns = new Set();
    const inFlightByUserCommand = new Set();
    const dispatchedMessages = new Map();

    function identityKey(m, sender) {
        return sender?.pn ?? sender?.lid ?? m.key.participant ?? m.chat;
    }

    function parseCommand(m) {
        const body = m.body;
        for (const prefix of prefixesByLength) {
            if (!body.startsWith(prefix)) {
                continue;
            }
            const rest = body.slice(prefix.length).trim();
            if (rest === '') {
                return null;
            }
            const parts = rest.split(/\s+/);
            const typedName = parts[0];
            const feature = features.getFeature(typedName)
                ?? features.getFeature(typedName.toLowerCase());
            return {
                prefix,
                command: feature?.name ?? typedName,
                typedName,
                args: parts.slice(1),
                text: parts.slice(1).join(' '),
                feature,
            };
        }
        if (m.isInteractiveResponse) {
            const typedName = body.trim().toLowerCase();
            const feature = features.getFeature(typedName);
            if (feature) {
                return {
                    prefix: '',
                    command: feature.name,
                    typedName,
                    args: [],
                    text: '',
                    feature,
                };
            }
        }
        return null;
    }

    function checkBanned(sender) {
        const id = sender?.pn ?? sender?.lid;
        if (id === undefined) {
            return false;
        }
        try {
            return store.isUserBanned(id);
        } catch (error) {
            reportError(log, 'ban check failed', { module: 'router', id }, error);
            return false;
        }
    }

    function checkCooldown(m, sender, parsed) {
        const cooldownMs = parsed.feature?.cooldown ?? 0;
        if (cooldownMs <= 0) {
            return { remainingMs: 0, stampKey: null };
        }
        const stampKey = `${identityKey(m, sender)}:${parsed.feature.name}`;
        const last = cooldownStamps.get(stampKey);
        if (last !== undefined) {
            const remainingMs = last.at + cooldownMs - Date.now();
            if (remainingMs > 0) {
                log.info({ plugin: parsed.feature.name, key: m.key }, 'command dropped: cooldown');
                return { remainingMs, stampKey };
            }
        }
        return { remainingMs: 0, stampKey };
    }

    function stampCooldown(stampKey) {
        cooldownStamps.set(stampKey, { at: Date.now(), notified: false });
        if (cooldownStamps.size > COOLDOWN_MAP_SWEEP_SIZE) {
            const now = Date.now();
            for (const [key, stamp] of cooldownStamps) {
                if (now - stamp.at > COOLDOWN_STAMP_MAX_AGE_MS) {
                    cooldownStamps.delete(key);
                }
            }
        }
    }

    function checkAntiSpam(m, sender) {
        const identity = identityKey(m, sender);
        const now = Date.now();
        const attempts = antiSpamAttempts.get(identity) ?? [];
        const recent = attempts.filter((stamp) => now - stamp < antiSpam.windowMs);
        if (recent.length >= antiSpam.maxCommands) {
            antiSpamAttempts.set(identity, recent);
            log.warn({ key: m.key }, 'command dropped: anti-spam');
            return true;
        }
        recent.push(now);
        antiSpamAttempts.set(identity, recent);
        if (antiSpamAttempts.size > ANTI_SPAM_MAP_SWEEP_SIZE) {
            for (const [other, stamps] of antiSpamAttempts) {
                if (stamps.every((stamp) => now - stamp >= antiSpam.windowMs)) {
                    antiSpamAttempts.delete(other);
                }
            }
        }
        return false;
    }

    async function readGroupMetadata(jid) {
        if (typeof fetchGroupMetadata === 'function') {
            try {
                const live = await fetchGroupMetadata(jid);
                if (live) {
                    try {
                        store.putGroupMetadata(live);
                    } catch (error) {
                        reportError(log, 'live group metadata could not be cached', { module: 'router', jid }, error);
                    }
                    return live;
                }
            } catch (error) {
                log.warn({ err: error, jid }, 'live group metadata fetch failed');
            }
        }
        const fresh = safeRead(() => store.getGroupMetadata(jid));
        if (fresh) {
            return fresh;
        }
        const stale = safeRead(() => store.getStaleGroupMetadata(jid));
        if (stale) {
            log.warn({ jid }, 'group gate used stale metadata');
        }
        return stale;
    }

    async function isGroupAdmin(m, sender) {
        const metadata = await readGroupMetadata(m.chat);
        if (!metadata) {
            return false;
        }
        const participant = (metadata.participants ?? []).find((candidate) => {
            if (typeof candidate?.id !== 'string') {
                return false;
            }
            return (sender?.pn !== undefined && isSameUser(candidate.id, sender.pn))
                || (sender?.lid !== undefined && isSameUser(candidate.id, sender.lid));
        });
        return participant?.admin === 'admin'
            || participant?.admin === 'superadmin'
            || participant?.isAdmin === true
            || participant?.isSuperAdmin === true;
    }

    async function passesGates(m, sender, feature) {
        if (feature.groupOnly && !m.isGroup) {
            log.info({ plugin: feature.name, key: m.key }, 'command denied: group only');
            return false;
        }
        if (feature.owner && !isOwner(sender, staff.owners)) {
            log.info({ plugin: feature.name, key: m.key }, 'command denied: owner only');
            return false;
        }
        if (feature.admin) {
            if (isOwner(sender, staff.owners)) {
                return true;
            }
            if (!m.isGroup) {
                log.info({ plugin: feature.name, key: m.key }, 'command denied: admin only');
                return false;
            }
            let admin = false;
            try {
                admin = await isGroupAdmin(m, sender);
            } catch (error) {
                reportError(log, 'admin gate failed', { module: 'router', plugin: feature.name, key: m.key }, error);
            }
            if (!admin) {
                log.info({ plugin: feature.name, key: m.key }, 'command denied: admin only');
                return false;
            }
        }
        return true;
    }

    async function notifyCooldown(m, parsed, remainingMs) {
        const seconds = Math.max(1, Math.ceil(remainingMs / 1000));
        try {
            await m.reply(`.${parsed.feature.name} masih cooldown, coba lagi dalam ${seconds} detik.`);
        } catch (error) {
            reportError(log, 'cooldown reply failed', { module: 'router', key: m.key }, error);
        }
    }

    async function suggestUnknown(m, parsed) {
        let nearest;
        let nearestDistance = Infinity;
        for (const feature of features.listFeatures()) {
            for (const candidate of [feature.name, ...(feature.aliases ?? [])]) {
                const distance = levenshtein(parsed.typedName.toLowerCase(), candidate.toLowerCase());
                if (distance < nearestDistance) {
                    nearestDistance = distance;
                    nearest = feature.name;
                }
            }
        }
        const reply = nearestDistance <= SUGGESTION_MAX_DISTANCE && nearest !== undefined
            ? `Perintah tidak ditemukan. Mungkin maksudmu *${mainPrefix}${nearest}*?`
            : 'Perintah tidak ditemukan.';
        try {
            await m.reply(reply);
        } catch (error) {
            reportError(log, 'unknown-command reply failed', { module: 'router', key: m.key }, error);
        }
    }

    async function routeNotify(message, sender) {
        try {
            const m = buildM({ message, sender, send, media });
            log.info(
                {
                    fromMe: m.fromMe,
                    isGroupStatus: m.isGroupStatus,
                    isEdited: m.isEdited,
                    editTextChanged: m.editTextChanged,
                    bodyLength: m.body?.length ?? null,
                    type: m.type ?? null,
                },
                'routeNotify entry',
            );
            if (m.fromMe) {
                return;
            }
            if (m.isGroupStatus) {
                return;
            }
            if (m.isEdited && !m.editTextChanged) {
                const prior = dispatchedMessages.get(m.key.id);
                if (prior && prior.body === m.body && Date.now() - prior.at < 600_000) {
                    log.info({ key: m.key }, 'command dropped: edited message with unchanged text');
                    return;
                }
            }
            if (m.body === undefined || m.body.trim() === '') {
                return;
            }
            const parsed = parseCommand(m);
            if (typeof afkCheck === 'function' && parsed?.feature?.name !== 'afk') {
                try {
                    await afkCheck(m, { suki, send, media, store, logger: log });
                } catch (error) {
                    log.warn({ err: error, key: m.key }, 'AFK hook failed; routing continues');
                }
            }
            if (!parsed) {
                return;
            }
            let gatedSender = sender;
            if (gatedSender.pn === undefined && gatedSender.lid !== undefined) {
                const pn = await resolveLidToPn(gatedSender.lid, {
                    store,
                    lidMapping: suki.signalRepository?.lidMapping,
                });
                if (pn !== null) {
                    gatedSender = { ...gatedSender, pn };
                    log.debug({ key: m.key }, 'sender PN resolved at gate time');
                }
            }
            if (checkBanned(gatedSender)) {
                log.info({ key: m.key }, 'command dropped: banned sender');
                return;
            }
            if (/^3EB0[0-9A-F]{18}$/.test(m.key.id ?? '')
                && m.message?.extendedTextMessage
                && !isOwner(gatedSender, staff.owners)) {
                log.info({ key: m.key }, 'command dropped: antibot');
                return;
            }
            const cooldown = checkCooldown(m, gatedSender, parsed);
            if (cooldown.remainingMs > 0) {
                const stamp = cooldownStamps.get(cooldown.stampKey);
                if (stamp && !stamp.notified) {
                    stamp.notified = true;
                    await notifyCooldown(m, parsed, cooldown.remainingMs);
                }
                return;
            }
            if (checkAntiSpam(m, gatedSender)) {
                return;
            }
            if (!parsed.feature) {
                await suggestUnknown(m, parsed);
                return;
            }
            const allowed = await passesGates(m, gatedSender, parsed.feature);
            if (!allowed) {
                return;
            }
            const runKey = `${identityKey(m, gatedSender)}:${parsed.feature.name}`;
            if (inFlightByUserCommand.has(runKey)) {
                log.info({ plugin: parsed.feature.name, key: m.key }, 'command dropped: still running');
                try {
                    await m.reply(`.${parsed.feature.name} masih berjalan, tunggu sampai selesai dulu.`);
                } catch (error) {
                    reportError(log, 'still-running reply failed', { module: 'router', key: m.key }, error);
                }
                return;
            }
            inFlightByUserCommand.add(runKey);
            stampCooldown(runKey);
            dispatchedMessages.set(m.key.id, { body: m.body, at: Date.now() });
            if (dispatchedMessages.size > 1000) {
                const cutoff = Date.now() - 600_000;
                for (const [id, entry] of dispatchedMessages) {
                    if (entry.at < cutoff) {
                        dispatchedMessages.delete(id);
                    }
                }
            }
            const runTask = (async () => {
                const dispatchStartedAt = Date.now();
                log.info(
                    { plugin: parsed.feature.name, isGroup: m.isGroup },
                    'command dispatch start',
                );
                try {
                    await parsed.feature.run(m, {
                        suki,
                        prefix: parsed.prefix,
                        command: parsed.command,
                        args: parsed.args,
                        text: parsed.text,
                        features,
                        store,
                        reloadPlugins,
                        calls: calls ?? null,
                        sticker: sticker ?? {},
                        senderKeyRotation: senderKeyRotation ?? null,
                    });
                    log.info(
                        {
                            plugin: parsed.feature.name,
                            isGroup: m.isGroup,
                            durationMs: Date.now() - dispatchStartedAt,
                        },
                        'command dispatch finish',
                    );
                } catch (error) {
                    log.info(
                        {
                            plugin: parsed.feature.name,
                            isGroup: m.isGroup,
                            durationMs: Date.now() - dispatchStartedAt,
                            errName: error instanceof Error ? error.name : typeof error,
                            errCode: error && typeof error === 'object' ? error.code : undefined,
                        },
                        'command dispatch error',
                    );
                    reportError(log, 'plugin threw', { module: 'router', plugin: parsed.feature.name, key: m.key }, error);
                    try {
                        await notifyError?.({ module: 'router', detail: parsed.feature.name }, error);
                    } catch {
                        // Owner notice is best-effort; the user reply below still runs.
                    }
                    try {
                        await m.reply('Terjadi kesalahan saat menjalankan perintah.');
                    } catch (replyError) {
                        reportError(log, 'error reply failed', { module: 'router', plugin: parsed.feature.name }, replyError);
                    }
                }
            })();
            inFlightRuns.add(runTask);
            void runTask.catch(() => {}).finally(() => {
                inFlightRuns.delete(runTask);
                inFlightByUserCommand.delete(runKey);
            });
        } catch (error) {
            reportError(log, 'routing failed', { module: 'router', key: message?.key }, error);
            await notifyError?.({ module: 'router' }, error);
        }
    }

    async function runFeatureHooks(m, hookName, info) {
        const payload = info !== null && typeof info === 'object'
            ? { ...info, suki }
            : { suki };
        for (const feature of features.listFeatures()) {
            const hook = feature[hookName];
            if (typeof hook !== 'function') {
                continue;
            }
            try {
                await hook.call(feature, m, payload);
            } catch (error) {
                reportError(log, 'feature hook threw', { module: 'router', feature: feature.name, hook: hookName }, error);
            }
        }
    }

    return { routeNotify, runFeatureHooks };
}
