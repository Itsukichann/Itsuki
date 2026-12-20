/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { proto } from '@whiskeysockets/baileys';

const REQUEST_TTL_MS = 60 * 60 * 1000;
const BATCH_DELAY_MS = 250;
const MAX_BATCH = 50;
const MAX_TRACKED = 200;

/**
 * Build the peer protocol message WA Web sends for missing
 * app-state sync keys (WAWebKeyManagementSendKeyRequestApi):
 * protocolMessage type APP_STATE_SYNC_KEY_REQUEST carrying
 * appStateSyncKeyRequest.keyIds, one entry per missing key.
 *
 * @param {string[]} keyIds - Base64 sync key ids.
 * @returns {object} Message content for relayMessage.
 */
export function buildSyncdKeyRequest(keyIds) {
    return {
        protocolMessage: {
            type: proto.Message.ProtocolMessage.Type.APP_STATE_SYNC_KEY_REQUEST,
            appStateSyncKeyRequest: {
                keyIds: keyIds.map((keyId) => ({ keyId: Buffer.from(keyId, 'base64') })),
            },
        },
    };
}

/**
 * Ask the account's other devices to re-share app-state sync
 * keys, the way Baileys' sendPeerDataOperationMessage relays
 * peer messages: to the own JID with category peer. Baileys
 * 7.2.4 stores incoming key shares and re-syncs collections
 * blocked on a missing key, but never sends this request, so
 * a key rotated on the phone while the bot was offline left
 * app-state dead until re-pairing.
 *
 * @param {object} suki - Baileys socket.
 * @param {string[]} keyIds - Base64 sync key ids to request.
 * @returns {Promise<string>} Relayed message id.
 */
export async function requestSyncdKeys(suki, keyIds) {
    const meId = suki.authState?.creds?.me?.id;
    if (!meId) {
        throw new Error('not authenticated');
    }
    const meJid = `${String(meId).split('@')[0].split(':')[0]}@s.whatsapp.net`;
    return suki.relayMessage(meJid, buildSyncdKeyRequest(keyIds), {
        additionalAttributes: {
            category: 'peer',
            push_priority: 'high_force',
        },
        additionalNodes: [{ tag: 'meta', attrs: { appdata: 'default' } }],
    });
}

/**
 * Watch app-state sync key reads for ids the store does not
 * hold and request them from the phone, mirroring WA Web's
 * WAWebSyncdHandleMissingKeys: collect missing ids, ask peer
 * devices once, and let the arriving key share unblock sync.
 * Requests wait for the connection to open, batch briefly,
 * and dedupe per key id for an hour; a key that arrives
 * clears its dedupe entry. Detection sits in the key store
 * because that is the layer every Baileys app-state read
 * passes through, including patch/snapshot decode.
 *
 * @param {object} options
 * @param {import('pino').Logger} [options.logger]
 * @param {boolean} [options.enabled] - Default true.
 * @returns {object} Wrapper plus attach/open hooks.
 */
export function createSyncdMissingKey({ logger, enabled = true } = {}) {
    const log = logger?.child({ module: 'syncd-missing-key' });
    const pending = new Set();
    const requested = new Map();
    let suki;
    let open = false;
    let timer;
    let flushing = false;

    function schedule() {
        if (timer === undefined && open && suki) {
            timer = setTimeout(() => {
                timer = undefined;
                void flush();
            }, BATCH_DELAY_MS);
            timer.unref?.();
        }
    }

    async function flush() {
        if (flushing || !open || !suki || pending.size === 0) {
            return;
        }
        flushing = true;
        let failed = false;
        const batch = [...pending].slice(0, MAX_BATCH);
        for (const keyId of batch) {
            pending.delete(keyId);
        }
        try {
            await requestSyncdKeys(suki, batch);
            const now = Date.now();
            for (const keyId of batch) {
                requested.set(keyId, now);
            }
            if (requested.size > MAX_TRACKED) {
                for (const [keyId, at] of requested) {
                    if (now - at >= REQUEST_TTL_MS || requested.size <= MAX_TRACKED) {
                        requested.delete(keyId);
                    }
                }
            }
            log?.warn({ count: batch.length }, 'requested missing app-state sync keys from peer devices');
        } catch (error) {
            failed = true;
            for (const keyId of batch) {
                pending.add(keyId);
            }
            log?.warn({ err: error, count: batch.length }, 'app-state sync key request failed; will retry on next open');
        } finally {
            flushing = false;
            if (!failed && pending.size > 0 && open) {
                schedule();
            }
        }
    }

    function noteMissing(keyIds) {
        if (!enabled) {
            return;
        }
        const now = Date.now();
        let queued = false;
        for (const keyId of keyIds ?? []) {
            if (typeof keyId !== 'string' || keyId === '' || pending.has(keyId)) {
                continue;
            }
            if (now - (requested.get(keyId) ?? 0) < REQUEST_TTL_MS) {
                continue;
            }
            pending.add(keyId);
            queued = true;
        }
        if (queued) {
            schedule();
        }
    }

    function wrapKeys(keys) {
        return {
            ...keys,
            async get(type, ids) {
                const result = await keys.get(type, ids);
                if (type === 'app-state-sync-key' && Array.isArray(ids)) {
                    noteMissing(ids.filter((id) => !result?.[id]?.keyData?.length));
                }
                return result;
            },
            async set(data) {
                await keys.set(data);
                const arrived = data?.['app-state-sync-key'];
                if (arrived) {
                    for (const [keyId, keyData] of Object.entries(arrived)) {
                        if (keyData?.keyData?.length) {
                            pending.delete(keyId);
                            requested.delete(keyId);
                        }
                    }
                }
            },
        };
    }

    return {
        wrapKeys,
        noteMissing,
        attach(socket) {
            suki = socket;
            schedule();
        },
        markOpen() {
            open = true;
            schedule();
        },
        markClosed() {
            open = false;
        },
        pendingCount: () => pending.size,
    };
}
