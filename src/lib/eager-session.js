/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { isHostedLidUser, isHostedPnUser, isLidUser, isPnUser } from '@whiskeysockets/baileys';

const WARM_TTL_MS = 60 * 60 * 1000;
const BATCH_DELAY_MS = 250;
const MAX_BATCH = 50;
const MAX_TRACKED = 1000;

function isUserJid(jid) {
    return typeof jid === 'string'
        && (isPnUser(jid) || isHostedPnUser(jid) || isLidUser(jid) || isHostedLidUser(jid));
}

function userPart(jid) {
    return String(jid ?? '').split('@')[0].split(':')[0];
}

/**
 * Establish Signal sessions before the first send needs them.
 * WA Web eagerly establishes the E2EE session and prefetches
 * identity keys when a chat opens; Baileys exposes the primitive
 * (`assertSessions`, which fetches the key bundle, identity key
 * included, for jids without a session) but only calls it inside
 * a send, so the first reply to a new contact pays the fetch.
 * Warming is batched and deduplicated, never blocks the caller,
 * and failures are logged and dropped: the send path still
 * asserts sessions itself, so a failed warm only costs the
 * latency it was meant to save.
 *
 * @param {object} options
 * @param {import('@whiskeysockets/baileys').WASocket} options.suki - Baileys socket.
 * @param {import('pino').Logger} [options.logger]
 * @param {boolean} [options.enabled] - Default true.
 * @returns {{ warm: (jids: Array<string | undefined>) => void }} Warmer handle.
 */
export function createEagerSessions({ suki, logger, enabled = true }) {
    const log = logger?.child({ module: 'eager-session' });
    const warmed = new Map();
    const pending = new Set();
    let timer;
    let flushing = false;

    function ownJids() {
        return [suki?.user?.id, suki?.user?.lid].filter(Boolean);
    }

    async function flush() {
        timer = undefined;
        if (flushing || pending.size === 0) {
            return;
        }
        flushing = true;
        const batch = [...pending].slice(0, MAX_BATCH);
        for (const jid of batch) {
            pending.delete(jid);
        }
        const startedAt = Date.now();
        try {
            const fetched = await suki.assertSessions(batch);
            const now = Date.now();
            for (const jid of batch) {
                warmed.set(jid, now);
            }
            if (warmed.size > MAX_TRACKED) {
                for (const [jid, at] of warmed) {
                    if (now - at >= WARM_TTL_MS || warmed.size <= MAX_TRACKED) {
                        warmed.delete(jid);
                    }
                }
            }
            log?.debug(
                { count: batch.length, fetched, durationMs: Date.now() - startedAt },
                'eager session warm done',
            );
        } catch (error) {
            log?.warn(
                { count: batch.length, err: error },
                'eager session warm failed; send path will assert sessions itself',
            );
        } finally {
            flushing = false;
            if (pending.size > 0) {
                schedule();
            }
        }
    }

    function schedule() {
        if (timer === undefined) {
            timer = setTimeout(() => {
                void flush();
            }, BATCH_DELAY_MS);
            timer.unref?.();
        }
    }

    function warm(jids) {
        if (!enabled || typeof suki?.assertSessions !== 'function') {
            return;
        }
        const own = new Set(ownJids().map(userPart));
        const now = Date.now();
        let queued = false;
        for (const jid of jids ?? []) {
            if (!isUserJid(jid) || own.has(userPart(jid))) {
                continue;
            }
            if (now - (warmed.get(jid) ?? 0) < WARM_TTL_MS || pending.has(jid)) {
                continue;
            }
            pending.add(jid);
            queued = true;
        }
        if (queued) {
            schedule();
        }
    }

    return { warm };
}
