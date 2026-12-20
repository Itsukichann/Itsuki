/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Retry pending-prekey/identity holder, mock plus observe.
 * Baileys 7.2.4 MessageRetryManager tracks recent messages
 * and pending phone requests, but a retry receipt that
 * arrives before the requester's pre-key bundle or identity
 * is known has no holder: the resend either happens at once
 * or is dropped. This holder parks such retries in memory
 * with a TTL and a cap, keyed by chat, message id, and
 * requester, and releases them only when the matching
 * pre-key/identity arrival is observed. Observe mode never
 * sends anything; mock mode simulates the full park/release
 * cycle for tests. Wiring observe() into the live receipt
 * path is a separate integration step.
 */

export const PENDING_KINDS = ['pending-prekey', 'pending-identity'];
export const PENDING_TTL_MS = 10 * 60 * 1000;
export const PENDING_CAP = 500;

function keyOf({ chat, messageId, requester }) {
    return `${chat ?? ''}|${messageId ?? ''}|${requester ?? ''}`;
}

/**
 * Create an in-memory pending-retry holder.
 *
 * @param {object} [options] - TTL, cap, clock for tests.
 * @returns {object} Holder with park/release/snapshot.
 */
export function createRetryPendingHolder({ ttlMs = PENDING_TTL_MS, cap = PENDING_CAP, now = Date.now } = {}) {
    const entries = new Map();
    const prune = () => {
        const cutoff = now() - ttlMs;
        for (const [key, entry] of entries) {
            if (entry.parkedAt <= cutoff) {
                entries.delete(key);
            }
        }
        while (entries.size > cap) {
            entries.delete(entries.keys().next().value);
        }
    };
    return {
        /**
         * Park one retry awaiting a pre-key or identity.
         *
         * @param {object} entry - Chat, message id, requester, kind.
         * @returns {object} Parked entry metadata.
         */
        park(entry) {
            if (!PENDING_KINDS.includes(entry?.kind)) {
                throw new Error(`kind pending tidak dikenal: ${entry?.kind}`);
            }
            prune();
            const parked = {
                chat: entry.chat,
                messageId: entry.messageId,
                requester: entry.requester,
                kind: entry.kind,
                count: entry.count,
                parkedAt: now(),
                observations: 1,
            };
            const existing = entries.get(keyOf(parked));
            if (existing) {
                existing.observations += 1;
                existing.count = entry.count ?? existing.count;
                return { ...existing, duplicate: true };
            }
            entries.set(keyOf(parked), parked);
            prune();
            return { ...parked, duplicate: false };
        },
        /**
         * Release entries whose awaited material arrived.
         *
         * @param {object} arrival - Kind plus optional requester/chat.
         * @returns {object[]} Released entry metadata.
         */
        release(arrival) {
            prune();
            const released = [];
            for (const [key, entry] of entries) {
                const kindMatches = entry.kind === arrival?.kind;
                const requesterMatches = !arrival?.requester || entry.requester === arrival.requester;
                const chatMatches = !arrival?.chat || entry.chat === arrival.chat;
                if (kindMatches && requesterMatches && chatMatches) {
                    released.push({ ...entry, waitedMs: now() - entry.parkedAt });
                    entries.delete(key);
                }
            }
            return released;
        },
        /**
         * Observe a classified retry stanza without acting.
         *
         * @param {object} classified - classifyRetryStanza output.
         * @param {object} [context] - hasPreKey/hasIdentity verdicts.
         * @returns {object} Would-park verdict.
         */
        observe(classified, context = {}) {
            if (!classified || classified.direction === 'out') {
                return { wouldPark: false, reason: 'bukan retry masuk' };
            }
            if (context.hasPreKey === false) {
                return { wouldPark: true, kind: 'pending-prekey' };
            }
            if (context.hasIdentity === false) {
                return { wouldPark: true, kind: 'pending-identity' };
            }
            return { wouldPark: false, reason: 'pre-key dan identity sudah diketahui/belum dipastikan kurang' };
        },
        /**
         * @returns {object[]} Live entries, oldest first.
         */
        snapshot() {
            prune();
            return [...entries.values()].map((entry) => ({ ...entry }));
        },
    };
}

/**
 * Mock the full park/release cycle; sends nothing.
 *
 * @returns {object} Mock verdict.
 */
export function retryPendingMock() {
    let clock = 1000;
    const holder = createRetryPendingHolder({ now: () => clock });
    holder.park({ chat: 'mock@g.us', messageId: 'MOCK1', requester: 'mock@lid', kind: 'pending-prekey', count: 1 });
    const duplicate = holder.park({ chat: 'mock@g.us', messageId: 'MOCK1', requester: 'mock@lid', kind: 'pending-prekey', count: 2 });
    clock += 5000;
    const released = holder.release({ kind: 'pending-prekey', requester: 'mock@lid' });
    return {
        ok: duplicate.duplicate === true && released.length === 1
            && released[0].waitedMs === 5000 && holder.snapshot().length === 0,
        released: released.length,
        waitedMs: released[0]?.waitedMs,
    };
}
