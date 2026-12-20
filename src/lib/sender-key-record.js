/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Sender-key distribution record. WA Web keeps, per group, the
 * set of devices an SKDM was sent to but not yet acked
 * (unackedSenderKeyHolders in WAWebApiParticipantStore, gated
 * by isSenderKeyDistributionRecordEnabled): recordSenderKey-
 * Distribution adds holders, markHasSenderKey removes them,
 * and hasStaleSenderKeyHolder flags a holder that is no
 * longer in the senderKey map. Baileys 7.2.4 has none of that:
 * its sender-key-memory is only a boolean map per chat
 * (device JID -> true, written after the distribution stanza
 * is sent), with no senderKeyId, no timestamp, and no ack
 * state, and no API reports who received an SKDM.
 *
 * This module is the bot-layer record on top of that memory:
 * per group/status/broadcast chat, which devices hold the
 * chain, when they were first seen holding it, the chain's
 * senderKeyId when obtainable, and whether an ack was ever
 * recorded. Baileys exposes no per-device SKDM ack, so acked
 * stays false until markAcked is called by a future hook;
 * unacked age is reported, not hidden. Recording is passive:
 * syncFromMemory folds the current sender-key-memory into the
 * record when asked (the .skrecord command), so firstSeenAt
 * is when the bot first observed the holder, which can lag
 * the real distribution. recordDistribution is the write API
 * a send-path hook would call with exact recipients.
 */

const SETTING = 'sender-key-distribution-record';
const MAX_CHATS = 200;
const MAX_DEVICES_PER_CHAT = 2000;
export const STALE_UNACKED_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * @param {string} jid - Chat JID.
 * @returns {boolean} True for group, status, and broadcast-list chats.
 */
export function isSenderKeyChat(jid) {
    return typeof jid === 'string'
        && (jid.endsWith('@g.us') || jid.endsWith('@broadcast'));
}

/**
 * @param {object} store - Bot store.
 * @returns {object} Records keyed by chat JID.
 */
export function readSenderKeyRecords(store) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(SETTING) || '{}');
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

function writeSenderKeyRecords(store, records) {
    const chats = Object.entries(records)
        .sort((a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0))
        .slice(0, MAX_CHATS);
    store.setSetting(SETTING, JSON.stringify(Object.fromEntries(chats)));
}

/**
 * Record an SKDM distribution to devices of one chat. A new
 * senderKeyId resets ack state, since holders of the old
 * chain have not acked the new one.
 *
 * @param {object} store - Bot store.
 * @param {object} entry - Distribution entry.
 * @param {string} entry.chatJid - Group, status, or broadcast JID.
 * @param {string[]} entry.devices - Device JIDs that received the SKDM.
 * @param {number} [entry.senderKeyId] - Chain key id, when known.
 * @param {number} [entry.at] - Distribution time, ms epoch.
 * @returns {object | null} Updated chat record, or null for a non-sender-key chat.
 */
export function recordDistribution(store, { chatJid, devices, senderKeyId, at = Date.now() }) {
    if (!isSenderKeyChat(chatJid) || !Array.isArray(devices)) {
        return null;
    }
    const records = readSenderKeyRecords(store);
    const chat = records[chatJid] && typeof records[chatJid] === 'object'
        ? records[chatJid]
        : { senderKeyId: null, updatedAt: at, devices: {} };
    if (!chat.devices || typeof chat.devices !== 'object') {
        chat.devices = {};
    }
    const knownId = Number.isInteger(senderKeyId) ? senderKeyId : null;
    if (knownId !== null && chat.senderKeyId !== null && chat.senderKeyId !== knownId) {
        for (const holder of Object.values(chat.devices)) {
            holder.acked = false;
            holder.ackedAt = null;
        }
    }
    if (knownId !== null) {
        chat.senderKeyId = knownId;
    }
    for (const device of devices) {
        if (typeof device !== 'string' || !device.includes('@')) {
            continue;
        }
        const holder = chat.devices[device];
        if (!holder) {
            if (Object.keys(chat.devices).length >= MAX_DEVICES_PER_CHAT) {
                continue;
            }
            chat.devices[device] = {
                firstSeenAt: at,
                senderKeyId: chat.senderKeyId,
                acked: false,
                ackedAt: null,
            };
        } else if (knownId !== null && holder.senderKeyId !== knownId) {
            holder.firstSeenAt = at;
            holder.senderKeyId = knownId;
            holder.acked = false;
            holder.ackedAt = null;
        }
    }
    chat.updatedAt = at;
    records[chatJid] = chat;
    writeSenderKeyRecords(store, records);
    return chat;
}

/**
 * Mark devices as having acked the current chain.
 *
 * @param {object} store - Bot store.
 * @param {string} chatJid - Group, status, or broadcast JID.
 * @param {string[]} devices - Device JIDs.
 * @param {number} [at] - Ack time, ms epoch.
 * @returns {number} Devices newly marked acked.
 */
export function markAcked(store, chatJid, devices, at = Date.now()) {
    const records = readSenderKeyRecords(store);
    const chat = records[chatJid];
    if (!chat?.devices) {
        return 0;
    }
    let marked = 0;
    for (const device of devices ?? []) {
        const holder = chat.devices[device];
        if (holder && !holder.acked) {
            holder.acked = true;
            holder.ackedAt = at;
            marked += 1;
        }
    }
    if (marked > 0) {
        chat.updatedAt = at;
        writeSenderKeyRecords(store, records);
    }
    return marked;
}

/**
 * Drop one chat's record, e.g. after a rotation.
 *
 * @param {object} store - Bot store.
 * @param {string} chatJid - Group, status, or broadcast JID.
 * @returns {boolean} True when a record was removed.
 */
export function forgetSenderKeyRecord(store, chatJid) {
    const records = readSenderKeyRecords(store);
    if (!records[chatJid]) {
        return false;
    }
    delete records[chatJid];
    writeSenderKeyRecords(store, records);
    return true;
}

/**
 * Parse the senderKeyId out of an SKDM: version byte, then
 * field 1 as a varint. Only the id is read, never chain key
 * material.
 *
 * @param {Buffer | Uint8Array} skdm - Serialized distribution message.
 * @returns {number | null} Sender key id, or null when unparsable.
 */
export function parseSenderKeyId(skdm) {
    if (!skdm || skdm.length < 3 || skdm[1] !== 0x08) {
        return null;
    }
    let value = 0;
    let shift = 0;
    for (let index = 2; index < skdm.length && shift < 35; index += 1) {
        value += (skdm[index] & 0x7f) * 2 ** shift;
        if ((skdm[index] & 0x80) === 0) {
            return Number.isSafeInteger(value) ? value : null;
        }
        shift += 7;
    }
    return null;
}

/**
 * Current chain id for a chat, when a chain already exists.
 * hasSenderKey guards each identity form first because
 * getSenderKeyDistributionMessage creates a chain on first
 * use, and a read must not do that.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} chatJid - Group, status, or broadcast JID.
 * @returns {Promise<number | null>} Sender key id, or null.
 */
export async function resolveSenderKeyId(suki, chatJid) {
    const repository = suki?.signalRepository;
    if (typeof repository?.hasSenderKey !== 'function'
        || typeof repository?.getSenderKeyDistributionMessage !== 'function') {
        return null;
    }
    for (const meId of [suki.user?.lid, suki.user?.id]) {
        if (!meId) {
            continue;
        }
        try {
            if (!await repository.hasSenderKey({ group: chatJid, meId })) {
                continue;
            }
            const skdm = await repository.getSenderKeyDistributionMessage({ group: chatJid, meId });
            const parsed = parseSenderKeyId(skdm);
            if (parsed !== null) {
                return parsed;
            }
        } catch {
            return null;
        }
    }
    return null;
}

/**
 * Fold Baileys sender-key-memory for the given chats into the
 * record. Holders already recorded keep their firstSeenAt;
 * holders missing from memory stay recorded so summarize can
 * flag them stale (rotated away or forgotten identity).
 *
 * @param {object} store - Bot store.
 * @param {object} keys - Signal key store (authState.keys).
 * @param {string[]} chatJids - Chats to sync.
 * @param {object} [options] - Sync options.
 * @param {object} [options.senderKeyIdByChat] - Known chain ids by chat JID.
 * @param {number} [options.at] - Sync time, ms epoch.
 * @returns {Promise<object>} Memory holders by chat JID.
 */
export async function syncFromMemory(store, keys, chatJids, { senderKeyIdByChat = {}, at = Date.now() } = {}) {
    const chats = [...new Set((chatJids ?? []).filter(isSenderKeyChat))];
    const memoryByChat = {};
    if (chats.length === 0 || typeof keys?.get !== 'function') {
        return memoryByChat;
    }
    const stored = await keys.get('sender-key-memory', chats).catch(() => ({}));
    for (const chatJid of chats) {
        const memory = stored?.[chatJid];
        const holders = memory && typeof memory === 'object'
            ? Object.entries(memory).filter(([, held]) => held === true).map(([device]) => device)
            : [];
        memoryByChat[chatJid] = holders;
        if (holders.length > 0) {
            recordDistribution(store, {
                chatJid,
                devices: holders,
                senderKeyId: senderKeyIdByChat[chatJid],
                at,
            });
        }
    }
    return memoryByChat;
}

/**
 * Per-chat summary with stale holders: recorded devices no
 * longer in sender-key-memory (WA Web's hasStaleSenderKey-
 * Holder shape), plus unacked holders older than the stale
 * window when memory state is unknown for the chat.
 *
 * @param {object} records - Records from readSenderKeyRecords.
 * @param {object} [memoryByChat] - Current holders by chat JID, from syncFromMemory.
 * @param {number} [now] - Current time, ms epoch.
 * @returns {Array<object>} Summaries, most recently updated first.
 */
export function summarizeSenderKeyRecords(records, memoryByChat = {}, now = Date.now()) {
    return Object.entries(records ?? {})
        .map(([chatJid, chat]) => {
            const devices = chat?.devices && typeof chat.devices === 'object' ? chat.devices : {};
            const memory = Array.isArray(memoryByChat[chatJid]) ? new Set(memoryByChat[chatJid]) : null;
            const stale = [];
            const unacked = [];
            let acked = 0;
            for (const [device, holder] of Object.entries(devices)) {
                if (holder?.acked) {
                    acked += 1;
                } else {
                    unacked.push(device);
                }
                const goneFromMemory = memory !== null && !memory.has(device);
                const oldUnacked = !holder?.acked
                    && now - (holder?.firstSeenAt ?? now) >= STALE_UNACKED_MS;
                if (goneFromMemory || (memory === null && oldUnacked)) {
                    stale.push(device);
                }
            }
            return {
                chatJid,
                senderKeyId: chat?.senderKeyId ?? null,
                updatedAt: chat?.updatedAt ?? null,
                holders: Object.keys(devices).length,
                acked,
                unacked,
                stale,
                inMemory: memory ? memory.size : null,
            };
        })
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}
