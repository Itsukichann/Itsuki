/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';

const DEDUPE_WINDOW_MS = 60 * 60 * 1000;
const MAX_RECENT = 200;

function sameBytes(a, b) {
    if (!a || !b) {
        return false;
    }
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && left.equals(right);
}

function fingerprint(bytes) {
    return createHash('sha256').update(Buffer.from(bytes)).digest('hex').slice(0, 16);
}

/**
 * Watch Signal identity-key writes for replacements. Baileys
 * refreshes a peer session silently when its identity key
 * changes (reinstall, new primary device, or a key the owner
 * should verify); WA Web marks the security code as changed.
 * This wraps the key store so a replacement of an existing
 * identity key is reported, and a first-seen key is handed
 * to onFirstSeen for pinning (identity-cutoff.js).
 *
 * @param {object} options
 * @param {(alert: { id: string, fingerprint: string }) => void} options.onChange - Called once per replaced identity; must not throw back into the key store.
 * @param {(seen: { id: string, fingerprint: string }) => void} [options.onFirstSeen] - Called when an identity is stored with no previous value, for pinning; must not throw back into the key store.
 * @param {import('pino').Logger} [options.logger]
 * @returns {{ wrapKeys: (keys: object) => object }} Key-store wrapper.
 */
export function createIdentityAlert({ onChange, onFirstSeen, logger }) {
    const log = logger?.child({ module: 'identity-alert' });
    const recent = new Map();

    function report(id, identity) {
        const print = fingerprint(identity);
        const signature = `${id}:${print}`;
        const now = Date.now();
        if (now - (recent.get(signature) ?? 0) < DEDUPE_WINDOW_MS) {
            return;
        }
        recent.set(signature, now);
        if (recent.size > MAX_RECENT) {
            for (const [key, at] of recent) {
                if (now - at >= DEDUPE_WINDOW_MS) {
                    recent.delete(key);
                }
            }
        }
        log?.warn({ id }, 'peer identity key changed');
        try {
            onChange({ id, fingerprint: print });
        } catch (error) {
            log?.error({ err: error }, 'identity alert callback failed');
        }
    }

    function wrapKeys(keys) {
        return {
            ...keys,
            async set(data) {
                const identities = data?.['identity-key'];
                let previous;
                if (identities && Object.keys(identities).length > 0) {
                    previous = await keys.get('identity-key', Object.keys(identities))
                        .catch(() => undefined);
                }
                await keys.set(data);
                if (!previous) {
                    return;
                }
                for (const [id, identity] of Object.entries(identities)) {
                    if (!identity) {
                        continue;
                    }
                    if (previous[id] && !sameBytes(previous[id], identity)) {
                        report(id, identity);
                    } else if (!previous[id] && onFirstSeen) {
                        try {
                            onFirstSeen({ id, fingerprint: fingerprint(identity) });
                        } catch (error) {
                            log?.error({ err: error }, 'identity first-seen callback failed');
                        }
                    }
                }
            },
        };
    }

    return { wrapKeys };
}
