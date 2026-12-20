/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';
import {
    decodeSyncdMutations,
    extractSyncdPatches,
    newLTHashState,
} from '@whiskeysockets/baileys';

/**
 * NCT salt sync observation, WA Web's WAWebNctSaltSync.
 * The record lives in syncd regular_high under index
 * nct_salt_sync (WAWebSyncdConst Actions.NctSaltSync,
 * CollectionName.RegularHigh); WA Web stores
 * value.nctSaltSyncAction.salt base64 in user prefs and
 * deletes it on a remove mutation. Baileys 7.2.4 has no
 * nctSalt code in lib at all, but its protococktail proto
 * does carry SyncActionValue.nctSaltSyncAction {salt}, so
 * decodeSyncdMutations already surfaces the field and no
 * raw-byte parsing is needed. Here the regular_high
 * snapshot is fetched and decrypted capture-only, exactly
 * like chat-lock: nothing is applied, no version or
 * LT-hash state is saved, and the salt itself never
 * leaves this module; only presence, size, and a short
 * SHA-256 fingerprint are reported.
 */

const REMOVE = 1;

/**
 * Metadata of one decoded mutation, or undefined when it
 * is not the nct_salt_sync record. The salt bytes are
 * hashed in place and never returned.
 *
 * @param {object} mutation - {syncAction, index, operation}.
 * @returns {object | undefined} Record metadata.
 */
export function parseNctSaltMutation({ syncAction, index, operation }) {
    if (index?.[0] !== 'nct_salt_sync') {
        return undefined;
    }
    const timestamp = Number(syncAction?.value?.timestamp ?? 0);
    if (operation === REMOVE) {
        return { operation: 'remove', timestamp };
    }
    const salt = syncAction?.value?.nctSaltSyncAction?.salt;
    if (!salt?.length) {
        return { operation: 'set', timestamp, malformed: 'salt hilang di nctSaltSyncAction' };
    }
    return {
        operation: 'set',
        timestamp,
        saltBytes: salt.length,
        fingerprint: createHash('sha256').update(Buffer.from(salt)).digest('hex').slice(0, 16),
    };
}

/**
 * Fetch the regular_high snapshot and capture only the
 * nct_salt_sync record. Nothing is applied.
 *
 * @param {object} suki - Baileys socket.
 * @returns {Promise<object>} Latest record metadata, or {absent: true}.
 */
export async function fetchNctSalt(suki) {
    const reply = await suki.query({
        tag: 'iq',
        attrs: { to: 's.whatsapp.net', xmlns: 'w:sync:app:state', type: 'set' },
        content: [{
            tag: 'sync',
            attrs: {},
            content: [{
                tag: 'collection',
                attrs: { name: 'regular_high', version: '0', return_snapshot: 'true' },
            }],
        }],
    });
    let host;
    try {
        host = typeof suki.getMediaHost === 'function' ? suki.getMediaHost() : undefined;
    } catch {
        host = undefined;
    }
    const pages = await extractSyncdPatches(reply, {}, host);
    const page = pages?.regular_high;
    if (!page) {
        return { absent: true, recordsScanned: 0, nctRecords: 0 };
    }
    let found;
    let nctRecords = 0;
    const onMutation = (mutation) => {
        const parsed = parseNctSaltMutation(mutation);
        if (!parsed) {
            return;
        }
        nctRecords += 1;
        if (!found || parsed.timestamp >= found.timestamp) {
            found = parsed;
        }
    };
    const getKey = async (id) => {
        const keys = await suki.authState.keys.get('app-state-sync-key', [id]);
        return keys?.[id];
    };
    const records = [
        ...(page.snapshot?.records ?? []),
        ...(page.patches ?? []).flatMap((patch) => patch.mutations ?? []),
    ];
    if (records.length) {
        await decodeSyncdMutations(records, newLTHashState(), getKey, onMutation, true);
    }
    if (!found) {
        return { absent: true, recordsScanned: records.length, nctRecords };
    }
    return { ...found, recordsScanned: records.length, nctRecords };
}
