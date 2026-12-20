/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { areJidsSameUser, isJidGroup } from '@whiskeysockets/baileys';
import { forgetGroupRootKeyIngest } from './group-root-key-ingest.js';
import { forgetGroupRootKeyObservations } from './group-root-key-observe.js';
import { ownSenderKeyIds } from './sender-key-rotation.js';
import { forgetSenderKeyRecord } from './sender-key-record.js';

/**
 * Group encryption-data deletion when this account leaves or is
 * removed, after WA Web's WAWebGroupEncryptionDataDeletion and
 * WAWebGroupRootKeyRemovalFence. Baileys 7.2.4 deletes nothing:
 * groupLeave is only the leave IQ, and a self-removal merely
 * marks the chat read-only. The bot's own sender-key chain,
 * delivery memory, distribution record, and root-key
 * observations for the group would otherwise persist forever,
 * and a later re-add would reuse the pre-removal chain.
 *
 * Cleanup is local only and fenced by a per-group epoch: a
 * removal records the epoch it saw, a re-add bumps it, and a
 * cleanup that finishes after a re-add deletes nothing that
 * belongs to the new membership. Other participants' chains
 * are untouched; the key store has no enumeration, so they
 * cannot be listed safely.
 */

const EPOCH_SETTING = 'group-removal-epochs';
const PENDING_SETTING = 'group-encryption-deletion-pending';
const MAX_TRACKED = 200;

function readMap(store, key) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(key) ?? '{}');
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

function writeMap(store, key, value) {
    try {
        const entries = Object.entries(value).slice(-MAX_TRACKED);
        store?.setSetting?.(key, JSON.stringify(Object.fromEntries(entries)));
    } catch {
        // Cleanup bookkeeping must never break event handling.
    }
}

function participantIds(participant) {
    if (typeof participant === 'string') {
        return [participant];
    }
    return [participant?.id, participant?.lid, participant?.phoneNumber].filter(Boolean);
}

/**
 * Whether a participants payload removes this account itself.
 *
 * @param {object} payload - group-participants.update payload.
 * @param {Array<string | undefined>} ownJids - Own PN and LID JIDs.
 * @returns {boolean} True when the bot is among the removed.
 */
export function isSelfRemoval(payload, ownJids) {
    if (payload?.action !== 'remove' || !isJidGroup(payload?.id)) {
        return false;
    }
    const own = (ownJids ?? []).filter(Boolean);
    return (payload.participants ?? []).some((participant) => participantIds(participant)
        .some((id) => own.some((mine) => areJidsSameUser(id, mine))));
}

/**
 * Whether a participants payload re-adds this account.
 *
 * @param {object} payload - group-participants.update payload.
 * @param {Array<string | undefined>} ownJids - Own PN and LID JIDs.
 * @returns {boolean} True when the bot is among the added.
 */
export function isSelfAdd(payload, ownJids) {
    if (payload?.action !== 'add' || !isJidGroup(payload?.id)) {
        return false;
    }
    const own = (ownJids ?? []).filter(Boolean);
    return (payload.participants ?? []).some((participant) => participantIds(participant)
        .some((id) => own.some((mine) => areJidsSameUser(id, mine))));
}

/**
 * Bump the removal epoch for a group, fencing pending cleanups.
 *
 * @param {object} store - Bot store facade.
 * @param {string} groupJid - Group JID.
 * @returns {number} The new epoch.
 */
export function bumpGroupRemovalEpoch(store, groupJid) {
    const epochs = readMap(store, EPOCH_SETTING);
    epochs[groupJid] = (Number(epochs[groupJid]) || 0) + 1;
    writeMap(store, EPOCH_SETTING, epochs);
    return epochs[groupJid];
}

function currentEpoch(store, groupJid) {
    return Number(readMap(store, EPOCH_SETTING)[groupJid]) || 0;
}

/**
 * Delete this account's encryption data for one group.
 *
 * @param {object} options
 * @param {object} options.suki - Baileys socket.
 * @param {object} options.store - Bot store facade.
 * @param {string} options.groupJid - Group JID.
 * @param {number} [options.epoch] - Epoch captured at removal;
 * a newer epoch means the bot rejoined and nothing is deleted.
 * @param {import('pino').Logger} [options.logger]
 * @returns {Promise<object>} Cleanup summary.
 */
export async function deleteGroupEncryptionData({ suki, store, groupJid, epoch, logger }) {
    if (!isJidGroup(groupJid)) {
        return { deleted: false, reason: 'not-a-group' };
    }
    if (epoch !== undefined && currentEpoch(store, groupJid) !== epoch) {
        const pending = readMap(store, PENDING_SETTING);
        delete pending[groupJid];
        writeMap(store, PENDING_SETTING, pending);
        return { deleted: false, reason: 'epoch-fenced' };
    }
    const keys = suki?.authState?.keys;
    const ids = ownSenderKeyIds(groupJid, [suki?.user?.id, suki?.user?.lid]);
    let hadChain = false;
    if (ids.length > 0 && typeof keys?.set === 'function') {
        const existing = typeof keys.get === 'function'
            ? await keys.get('sender-key', ids).catch(() => ({}))
            : {};
        hadChain = ids.some((id) => !!existing?.[id]);
        await keys.set({ 'sender-key': Object.fromEntries(ids.map((id) => [id, null])) });
    }
    if (typeof suki?.resetGroupSenderKeyMemory === 'function') {
        await suki.resetGroupSenderKeyMemory(groupJid).catch(() => {});
    }
    forgetSenderKeyRecord(store, groupJid);
    const observations = forgetGroupRootKeyObservations(store, groupJid);
    forgetGroupRootKeyIngest(store, groupJid);
    const pending = readMap(store, PENDING_SETTING);
    delete pending[groupJid];
    writeMap(store, PENDING_SETTING, pending);
    logger?.info(
        { module: 'group-encryption-deletion', chat: groupJid, hadChain, observations },
        'group encryption data deleted after self removal',
    );
    return { deleted: true, hadChain, observations };
}

/**
 * Record a removal whose cleanup could not run yet, WA Web's
 * failed-deletion retry list in miniature.
 *
 * @param {object} store - Bot store facade.
 * @param {string} groupJid - Group JID.
 * @param {number} epoch - Epoch captured at removal.
 */
export function recordPendingGroupDeletion(store, groupJid, epoch) {
    const pending = readMap(store, PENDING_SETTING);
    pending[groupJid] = { leftAt: Date.now(), epoch };
    writeMap(store, PENDING_SETTING, pending);
}

/**
 * Retry pending cleanups, e.g. on connection open.
 *
 * @param {object} options
 * @param {object} options.suki - Baileys socket.
 * @param {object} options.store - Bot store facade.
 * @param {import('pino').Logger} [options.logger]
 * @returns {Promise<number>} Groups cleaned.
 */
export async function retryPendingGroupDeletions({ suki, store, logger }) {
    const pending = readMap(store, PENDING_SETTING);
    let cleaned = 0;
    for (const [groupJid, entry] of Object.entries(pending)) {
        const result = await deleteGroupEncryptionData({
            suki,
            store,
            groupJid,
            epoch: entry?.epoch,
            logger,
        }).catch(() => ({ deleted: false }));
        if (result.deleted) {
            cleaned += 1;
        }
    }
    return cleaned;
}
