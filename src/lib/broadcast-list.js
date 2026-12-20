/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';
import { jidNormalizedUser } from '@whiskeysockets/baileys';
import { buildBroadcastEphemeral } from './broadcast-ephemeral.js';
import { ownSenderKeyIds } from './sender-key-rotation.js';

/**
 * Broadcast-list sender key. Baileys 7.2.4 has no broadcast
 * list code: a <listId>@broadcast JID falls into the DM
 * pairwise path. The relay patch treats it like status
 * (sender-key ciphertext, SKDM only to devices missing from
 * the delivery memory, bare <to> nodes for keyed users, phash
 * attr), following WAWebEncryptAndSendBroadcastMsg. Recipients
 * come from the bot registry because Baileys does not sync
 * list definitions; the list JID must be one the phone created.
 * A changed audience rotates the chain before sending, the
 * lazy equivalent of WA Web's security rotation when a stored
 * device leaves the fanout.
 */

const SETTING = 'broadcast-lists';

/**
 * @param {object} store - Bot store.
 * @returns {object} Registry {name: {jid, recipients, audience}}.
 */
export function readBroadcastLists(store) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(SETTING) || '{}');
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function writeBroadcastLists(store, lists) {
    store.setSetting(SETTING, JSON.stringify(lists));
}

/**
 * @param {object} store - Bot store.
 * @param {string} name - List name.
 * @param {string} jid - List JID (<listId>@broadcast).
 * @param {string[]} recipients - Recipient user JIDs.
 * @returns {object} Stored list.
 */
export function saveBroadcastList(store, name, jid, recipients) {
    const lists = readBroadcastLists(store);
    lists[name] = {
        jid,
        recipients: [...new Set(recipients.map((entry) => jidNormalizedUser(entry)))],
        audience: lists[name]?.audience,
    };
    writeBroadcastLists(store, lists);
    return lists[name];
}

/**
 * @param {object} store - Bot store.
 * @param {string} name - List name.
 * @returns {boolean} True when a list was removed.
 */
export function deleteBroadcastList(store, name) {
    const lists = readBroadcastLists(store);
    if (!lists[name]) {
        return false;
    }
    delete lists[name];
    writeBroadcastLists(store, lists);
    return true;
}

function audienceSignature(recipients) {
    return createHash('sha256')
        .update([...recipients].sort().join('\n'))
        .digest('hex')
        .slice(0, 16);
}

/**
 * Send text to a registered broadcast list, rotating the
 * sender-key chain first when the audience changed.
 *
 * @param {object} options
 * @param {object} options.suki - Baileys socket.
 * @param {object} options.store - Bot store.
 * @param {object} options.keys - Signal key store.
 * @param {string} options.name - List name.
 * @param {string} options.text - Message text.
 * @returns {Promise<object>} Send summary.
 */
export async function sendBroadcast({ suki, store, keys, name, text }) {
    const lists = readBroadcastLists(store);
    const list = lists[name];
    if (!list) {
        throw new Error(`daftar broadcast "${name}" tidak ada`);
    }
    if (!list.recipients?.length) {
        throw new Error(`daftar broadcast "${name}" tidak punya penerima`);
    }
    const signature = audienceSignature(list.recipients);
    let rotated = false;
    let dirty = [];
    try {
        dirty = JSON.parse(store?.getSetting?.('broadcast-rotate-dirty') || '[]');
    } catch {
        dirty = [];
    }
    const identityDirty = Array.isArray(dirty) && dirty.includes(list.jid);
    if (identityDirty) {
        store.setSetting('broadcast-rotate-dirty', JSON.stringify(dirty.filter((entry) => entry !== list.jid)));
    }
    if (identityDirty || (list.audience && list.audience !== signature)) {
        const ids = ownSenderKeyIds(list.jid, [suki?.user?.id, suki?.user?.lid]);
        if (ids.length && typeof keys?.set === 'function') {
            await keys.set({
                'sender-key': Object.fromEntries(ids.map((id) => [id, null])),
            });
        }
        await suki.resetGroupSenderKeyMemory?.(list.jid);
        rotated = true;
    }
    const ephemeral = await buildBroadcastEphemeral({
        suki,
        store,
        broadcastJid: list.jid,
        recipients: list.recipients,
    }).catch(() => null);
    const sent = await suki.sendMessage(list.jid, ephemeral
        ? { text, contextInfo: { ephemeralSharedSecret: ephemeral.sharedSecret } }
        : { text }, {
        broadcastJidList: list.recipients,
        ...(ephemeral ? { broadcastEphSettingMap: ephemeral.map } : {}),
    });
    list.audience = signature;
    writeBroadcastLists(store, lists);
    return {
        recipients: list.recipients.length,
        rotated,
        ephemeral: !!ephemeral,
        id: sent?.key?.id,
    };
}
