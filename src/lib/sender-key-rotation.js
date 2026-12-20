/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';
import { isJidGroup, isJidStatusBroadcast, jidDecode } from '@whiskeysockets/baileys';

/**
 * Sender-key rotation for groups and status. Baileys 7.2.4 only
 * redistributes the existing chain: a member who left keeps a
 * chain that still derives every later message key. WA Web
 * deletes its own sender-key chain before the next group send
 * after a departure (WAWebSendGroupSkmsgJob, rotateKey in
 * WAWebDBGroupParticipant), so the next send creates a fresh
 * chain and distributes it to current participants only.
 *
 * The primitive here is the same deletion: drop the bot's own
 * `sender-key` records for the chat (both PN and LID identity
 * forms, id shape `group::user::device` as libsignal's
 * senderKeyId builds it) plus the sender-key delivery memory,
 * so Baileys' next group/status send generates a new chain and
 * re-distributes it. Rotation is lazy, matching WA Web: a group
 * is marked when a participant is removed and rotated inside
 * the send queue right before the next send to it. Status has
 * no participant event, so the audience signature is tracked
 * instead: a changed or unknown audience rotates before posting.
 *
 * Status SKDM caching follows WAWebUserPrefsStatus: Baileys is
 * patched to consult the same sender-key delivery memory for
 * status@broadcast as for groups, so a repeat post to the same
 * audience sends no SKDM fanout and only devices missing from
 * the memory (new device, forgotten identity) are keyed. The
 * audience signature persists in the store, and every rotation
 * clears the delivery memory with the chain, so a fresh chain
 * is never withheld from devices the memory still lists.
 */

const MAX_DIRTY_GROUPS = 1000;
const STATUS_AUDIENCE_SETTING = 'status-sender-key-audience';
const STATUS_JID = 'status@broadcast';
const BROADCAST_DIRTY_SETTING = 'broadcast-rotate-dirty';

/**
 * Own sender-key record ids for one chat, one per identity form.
 *
 * @param {string} chatJid - Group JID or status@broadcast.
 * @param {Array<string | undefined>} ownJids - Own PN and LID JIDs.
 * @returns {string[]} Sender-key record ids.
 */
export function ownSenderKeyIds(chatJid, ownJids) {
    const ids = new Set();
    for (const jid of ownJids ?? []) {
        const decoded = typeof jid === 'string' ? jidDecode(jid) : undefined;
        if (decoded?.user) {
            ids.add(`${chatJid}::${decoded.user}::${decoded.device ?? 0}`);
        }
    }
    return [...ids];
}

/**
 * @param {object} options
 * @param {object} options.suki - Baileys socket (own ids, memory reset).
 * @param {object} options.keys - Signal key store from the auth state.
 * @param {object} [options.store] - Bot store for the persisted status audience signature.
 * @param {import('pino').Logger} [options.logger]
 * @param {boolean} [options.enabled] - Default true.
 * @returns {{ markGroupDirty: (groupJid: string) => void, beforeSend: (jid: string, sendOptions?: object) => Promise<boolean>, rotateNow: (chatJid: string) => Promise<boolean>, forgetStatusUser: (identityId: string) => Promise<number> }}
 */
export function createSenderKeyRotation({ suki, keys, store, logger, enabled = true }) {
    const log = logger?.child({ module: 'sender-key-rotation' });
    const dirtyGroups = new Set();
    let lastStatusAudience = store?.getSetting?.(STATUS_AUDIENCE_SETTING) || undefined;

    function ownJids() {
        return [suki?.user?.id, suki?.user?.lid];
    }

    async function rotate(chatJid, reason) {
        const ids = ownSenderKeyIds(chatJid, ownJids());
        if (ids.length === 0 || typeof keys?.set !== 'function') {
            return false;
        }
        const existing = typeof keys.get === 'function'
            ? await keys.get('sender-key', ids).catch(() => ({}))
            : {};
        await keys.set({
            'sender-key': Object.fromEntries(ids.map((id) => [id, null])),
        });
        if ((isJidGroup(chatJid) || chatJid?.endsWith('@broadcast'))
            && typeof suki?.resetGroupSenderKeyMemory === 'function') {
            await suki.resetGroupSenderKeyMemory(chatJid);
        }
        log?.info(
            { chat: chatJid, reason, hadChain: ids.some((id) => !!existing?.[id]) },
            'sender key rotated; next send creates a fresh chain',
        );
        return true;
    }

    function markGroupDirty(groupJid) {
        if (!enabled || !isJidGroup(groupJid)) {
            return;
        }
        if (dirtyGroups.size >= MAX_DIRTY_GROUPS) {
            dirtyGroups.clear();
        }
        dirtyGroups.add(groupJid);
    }

    async function beforeSend(jid, sendOptions = {}) {
        if (!enabled) {
            return false;
        }
        try {
            if (isJidGroup(jid) && dirtyGroups.has(jid)) {
                dirtyGroups.delete(jid);
                return await rotate(jid, 'participant-removed');
            }
            if (jid?.endsWith('@broadcast') && !isJidStatusBroadcast(jid)) {
                const dirty = readDirtyBroadcasts();
                if (dirty.includes(jid)) {
                    writeDirtyBroadcasts(dirty.filter((entry) => entry !== jid));
                    return await rotate(jid, 'broadcast-identity-or-retry');
                }
            }
            if (isJidStatusBroadcast(jid)) {
                const audience = Array.isArray(sendOptions?.statusJidList)
                    ? createHash('sha256')
                        .update([...sendOptions.statusJidList].sort().join(','))
                        .digest('hex')
                    : undefined;
                const changed = audience === undefined || audience !== lastStatusAudience;
                lastStatusAudience = audience;
                if (audience === undefined) {
                    store?.deleteSetting?.(STATUS_AUDIENCE_SETTING);
                } else if (changed) {
                    store?.setSetting?.(STATUS_AUDIENCE_SETTING, audience);
                }
                if (changed) {
                    return await rotate(jid, 'status-audience');
                }
            }
        } catch (error) {
            log?.warn({ chat: jid, err: error }, 'sender key rotation failed; sending with the existing chain');
        }
        return false;
    }

    async function rotateNow(chatJid) {
        dirtyGroups.delete(chatJid);
        return rotate(chatJid, 'manual');
    }

    async function forgetStatusUser(identityId) {
        const user = String(identityId ?? '').split('@')[0].split(':')[0].split('.')[0];
        if (!user || typeof keys?.get !== 'function' || typeof keys?.set !== 'function') {
            return 0;
        }
        try {
            const current = await keys.get('sender-key-memory', [STATUS_JID]);
            const memory = current?.[STATUS_JID];
            if (!memory || typeof memory !== 'object') {
                return 0;
            }
            const kept = Object.fromEntries(
                Object.entries(memory).filter(([deviceJid]) => jidDecode(deviceJid)?.user !== user),
            );
            const forgotten = Object.keys(memory).length - Object.keys(kept).length;
            if (forgotten > 0) {
                await keys.set({ 'sender-key-memory': { [STATUS_JID]: kept } });
                log?.info({ forgotten }, 'status sender-key memory forgotten for changed identity');
            }
            return forgotten;
        } catch (error) {
            log?.warn({ err: error }, 'status sender-key forget failed; retry resend still rekeys');
            return 0;
        }
    }

    function readDirtyBroadcasts() {
        try {
            const parsed = JSON.parse(store?.getSetting?.(BROADCAST_DIRTY_SETTING) || '[]');
            return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === 'string') : [];
        } catch {
            return [];
        }
    }

    function writeDirtyBroadcasts(list) {
        store?.setSetting?.(BROADCAST_DIRTY_SETTING, JSON.stringify([...new Set(list)].slice(0, 200)));
    }

    function markBroadcastDirty(listJid) {
        if (!enabled || !listJid?.endsWith('@broadcast') || isJidStatusBroadcast(listJid)) {
            return false;
        }
        writeDirtyBroadcasts([...readDirtyBroadcasts(), listJid]);
        return true;
    }

    async function forgetBroadcastUser(identityId) {
        const user = String(identityId ?? '').split('@')[0].split(':')[0].split('.')[0].split('_')[0];
        if (!user) {
            return 0;
        }
        let lists = {};
        try {
            lists = JSON.parse(store?.getSetting?.('broadcast-lists') || '{}');
        } catch {
            lists = {};
        }
        let marked = 0;
        for (const list of Object.values(lists)) {
            const recipients = Array.isArray(list?.recipients) ? list.recipients : [];
            const hit = recipients.some((jid) => String(jid).split('@')[0].split(':')[0] === user);
            if (hit && markBroadcastDirty(list.jid)) {
                marked += 1;
            }
        }
        if (marked) {
            log?.info({ marked }, 'broadcast lists marked for sender-key rotation after identity change');
        }
        return marked;
    }

    return { markGroupDirty, markBroadcastDirty, beforeSend, rotateNow, forgetStatusUser, forgetBroadcastUser };
}
