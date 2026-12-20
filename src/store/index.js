/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { BufferJSON } from '@whiskeysockets/baileys';
import { BotError } from '../lib/errors.js';
import { isPlaceholderContent } from '../lib/placeholder-fanout.js';
import { redactPasskeyStanza } from '../lib/passkey-probe.js';
import { redactTcTokenStanza } from '../lib/tc-token-harvest.js';
import { initializeSchema } from './schema.js';

// Baileys 7.2.0 keeps up to 256 recent sent messages with no TTL
// for retry receipts; the front cache keeps its own 512-entry,
// 5-minute shape.
const MESSAGE_CACHE_MAX = 512;
const MESSAGE_CACHE_TTL_MS = 5 * 60 * 1000;
// The LID-mapping cache expires after 3 days, despite the "7 days"
// comment in Baileys source; the value here is 3 days.
const LID_CACHE_MAX = 5000;
const LID_CACHE_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_LABELS = 20;
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

function createLruCache(max, ttlMs) {
    const entries = new Map();
    return {
        get(key, now = Date.now()) {
            const entry = entries.get(key);
            if (!entry) {
                return undefined;
            }
            if (entry.expiresAt <= now) {
                entries.delete(key);
                return undefined;
            }
            entries.delete(key);
            entries.set(key, entry);
            return entry.value;
        },
        set(key, value, now = Date.now()) {
            for (const [cachedKey, entry] of entries) {
                if (entry.expiresAt <= now) {
                    entries.delete(cachedKey);
                }
            }
            entries.delete(key);
            while (entries.size >= max) {
                const oldest = entries.keys().next();
                if (oldest.done) {
                    break;
                }
                entries.delete(oldest.value);
            }
            entries.set(key, { value, expiresAt: now + ttlMs });
        },
        delete(key) {
            entries.delete(key);
        },
    };
}

function fromMeFlag(key) {
    return key.fromMe === true ? 1 : 0;
}

function messageTimestampMs(wamMessage) {
    const stamp = wamMessage.messageTimestamp;
    if (typeof stamp === 'number') {
        return stamp * 1000;
    }
    if (stamp && typeof stamp.toNumber === 'function') {
        return stamp.toNumber() * 1000;
    }
    return Date.now();
}

function contactFromRow(row) {
    return {
        id: row.id,
        lid: row.lid ?? undefined,
        phoneNumber: row.phone_number ?? undefined,
        name: row.name ?? undefined,
        notify: row.notify ?? undefined,
        username: row.username ?? undefined,
        verifiedName: row.verified_name ?? undefined,
    };
}

function labelFromRow(row) {
    return {
        id: row.id,
        name: row.name,
        color: row.color,
        deleted: row.deleted === 1,
        predefinedId: row.predefined_id ?? undefined,
    };
}

/**
 * @typedef {object} StoreOptions
 * @property {string} dbPath - SQLite file holding the store tables.
 * @property {import('pino').Logger} logger
 * @property {number} [maxMessagesPerChat=200] - Retained messages per chat.
 * @property {number} [maxMessageAgeDays=30] - Retained message age in days.
 * @property {number} [groupMetadataTtlMs=300000] - Group-metadata freshness window.
 * @property {boolean} [includeUsersTable=true] - Create the users table.
 */

/**
 * @typedef {object} StoreHandle
 * @property {(key: import('@whiskeysockets/baileys').WAMessageKey) => import('@whiskeysockets/baileys').WAMessageContent | undefined} getMessage - Message lookup keyed by remoteJid, id, and fromMe.
 * @property {(key: import('@whiskeysockets/baileys').WAMessageKey) => boolean} hasOwnMessage - Exact fromMe lookup without the getMessage fallback.
 * @property {(wamMessage: import('@whiskeysockets/baileys').WAMessage) => boolean} putMessage - Store a message and prune its chat.
 * @property {(remoteJid: string, limit?: number) => import('@whiskeysockets/baileys').WAMessage[]} listMessages - Newest-first messages of one chat, rebuilt with key, content, timestamp, and sender when known.
 * @property {(contact: import('@whiskeysockets/baileys').Contact) => void} upsertContact - Merge one contact without erasing fields.
 * @property {(contacts: import('@whiskeysockets/baileys').Contact[]) => void} upsertContacts - Merge contacts in one transaction.
 * @property {(id: string) => import('@whiskeysockets/baileys').Contact | undefined} getContact - Read one contact on demand.
 * @property {(label: import('@whiskeysockets/baileys').Label) => boolean} upsertLabel - Store a label unless the label cap rejects it.
 * @property {(id: string) => import('@whiskeysockets/baileys').Label | undefined} getLabel - Read one label on demand.
 * @property {() => import('@whiskeysockets/baileys').Label[]} getLabels - Read all labels on demand.
 * @property {(association: import('@whiskeysockets/baileys').LabelAssociation, type: 'add' | 'remove') => void} setLabelAssociation - Add or remove one label association.
 * @property {(chatId: string) => Array<{ chatId: string, messageId: string, labelId: string }>} getLabelAssociations - Read a chat's label associations.
 * @property {(mapping: import('@whiskeysockets/baileys').LIDMapping) => boolean} putLidMapping - Store one LID mapping.
 * @property {(lid: string) => string | null} getPNForLID - Resolve a PN for a LID; null is a normal outcome.
 * @property {(pn: string) => string | null} getLIDForPN - Resolve a LID for a PN; null is a normal outcome.
 * @property {(jid: string) => import('@whiskeysockets/baileys').GroupMetadata | undefined} getGroupMetadata - Fresh metadata only; undefined on miss or expiry.
 * @property {(jid: string) => import('@whiskeysockets/baileys').GroupMetadata | undefined} getStaleGroupMetadata - Metadata regardless of expiry, for live-fetch failure fallback.
 * @property {(metadata: import('@whiskeysockets/baileys').GroupMetadata) => boolean} putGroupMetadata - Store metadata fetched live.
 * @property {(jid: string) => void} invalidateGroupMetadata - Drop cached metadata for a group.
 * @property {(id: string) => { id: string, banned: boolean, banReason: string | null, updatedAt: number } | undefined} getUser - Read one user row.
 * @property {(id: string, banned: boolean, reason?: string) => void} setUserBan - Record a user's ban state and reason.
 * @property {(id: string) => boolean} isUserBanned - Ban check for the router.
 * @property {(id: string) => { id: string, afk: boolean, reason: string | null, since: number | null } | undefined} getAfk - Read one user's AFK state.
 * @property {(id: string, reason?: string) => void} setAfk - Mark a user AFK, preserving ban state.
 * @property {(id: string) => void} clearAfk - Clear a user's AFK state, preserving ban state.
 * @property {(key: string) => string | undefined} getSetting - Read one bot setting; undefined when unset.
 * @property {(key: string, value: string) => void} setSetting - Store one bot setting.
 * @property {(key: string) => void} deleteSetting - Remove one bot setting.
 * @property {() => { contacts: number, labels: number, messages: number, lidMappings: number }} getCounts - Row counts for diagnostics.
 * @property {(node: object) => boolean} putRawStanza - Store one raw incoming stanza node; keeps the newest 500.
 * @property {(options?: {tag?: string, subtag?: string, limit?: number}) => object[]} getRawStanzas - Newest-first raw stanzas, optionally filtered by tag and by a descendant node tag.
 * @property {(entry: {keyId: number, publicKey: string, privateKey: string, signature: string}) => boolean} archiveSignedPreKey - Persist one signed pre-key by id, base64 parts; keeps the newest 16.
 * @property {(keyId: number) => {keyId: number, publicKey: string, privateKey: string, signature: string, archivedAt: number} | undefined} getArchivedSignedPreKey - Read one archived signed pre-key by id.
 * @property {() => Array<{keyId: number, archivedAt: number}>} listArchivedSignedPreKeys - Archived ids and times only, oldest first.
 * @property {(work: () => void) => void} transact - Run synchronous work inside one transaction; nested facade transactions become savepoints.
 * @property {() => void} close - Close the SQLite handle.
 */

/**
 * Open the own SQLite store: one file, WAL mode, a single handle.
 * Writes are synchronous; nothing is flushed at shutdown beyond
 * closing the handle.
 *
 * @param {StoreOptions} options - Database path and retention caps.
 * @returns {StoreHandle} The store facade.
 */
export function openStore(options) {
    const {
        dbPath,
        logger,
        maxMessagesPerChat = 200,
        maxMessageAgeDays = 30,
        groupMetadataTtlMs = 5 * 60 * 1000,
        includeUsersTable = true,
    } = options;

    mkdirSync(dirname(dbPath), { recursive: true });
    const db = new Database(dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    initializeSchema(db, { includeUsersTable });

    const log = logger.child({ module: 'store' });
    log.info({ dbPath }, 'store opened');

    const messageCache = createLruCache(MESSAGE_CACHE_MAX, MESSAGE_CACHE_TTL_MS);
    const lidCache = createLruCache(LID_CACHE_MAX, LID_CACHE_TTL_MS);

    const upsertContactStmt = db.prepare(`
        INSERT INTO contacts(id, lid, phone_number, name, notify, username, verified_name, updated_at)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            lid = COALESCE(excluded.lid, contacts.lid),
            phone_number = COALESCE(excluded.phone_number, contacts.phone_number),
            name = COALESCE(excluded.name, contacts.name),
            notify = COALESCE(excluded.notify, contacts.notify),
            username = COALESCE(excluded.username, contacts.username),
            verified_name = COALESCE(excluded.verified_name, contacts.verified_name),
            updated_at = excluded.updated_at
    `);
    const getContactStmt = db.prepare('SELECT id, lid, phone_number, name, notify, username, verified_name FROM contacts WHERE id = ?');
    const upsertLabelStmt = db.prepare(`
        INSERT INTO labels(id, name, color, deleted, predefined_id, updated_at)
        VALUES(?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            color = excluded.color,
            deleted = excluded.deleted,
            predefined_id = excluded.predefined_id,
            updated_at = excluded.updated_at
    `);
    const getLabelStmt = db.prepare('SELECT id, name, color, deleted, predefined_id FROM labels WHERE id = ?');
    const getLabelsStmt = db.prepare('SELECT id, name, color, deleted, predefined_id FROM labels ORDER BY name, id');
    const countLabelsStmt = db.prepare('SELECT COUNT(*) AS count FROM labels WHERE deleted = 0');
    const countLabelsTotalStmt = db.prepare('SELECT COUNT(*) AS count FROM labels');
    const addAssociationStmt = db.prepare('INSERT OR IGNORE INTO label_associations(chat_id, message_id, label_id) VALUES(?, ?, ?)');
    const removeAssociationStmt = db.prepare('DELETE FROM label_associations WHERE chat_id = ? AND message_id = ? AND label_id = ?');
    const getAssociationsStmt = db.prepare('SELECT chat_id, message_id, label_id FROM label_associations WHERE chat_id = ?');

    const putRawStanzaStmt = db.prepare('INSERT INTO raw_stanzas(tag, attrs_json, node_json, timestamp) VALUES(?, ?, ?, ?)');
    const pruneRawStanzasStmt = db.prepare('DELETE FROM raw_stanzas WHERE id <= (SELECT MAX(id) FROM raw_stanzas) - 500');
    const getRawStanzasStmt = db.prepare('SELECT tag, attrs_json, node_json, timestamp FROM raw_stanzas ORDER BY id DESC LIMIT ?');
    const getRawStanzasByTagStmt = db.prepare('SELECT tag, attrs_json, node_json, timestamp FROM raw_stanzas WHERE tag = ? ORDER BY id DESC LIMIT ?');
    const putMessageStmt = db.prepare('INSERT OR REPLACE INTO messages(remote_jid, id, from_me, participant, message_json, timestamp) VALUES(?, ?, ?, ?, ?, ?)');
    const getMessageStmt = db.prepare('SELECT message_json FROM messages WHERE remote_jid = ? AND id = ? AND from_me = ?');
    const listMessagesStmt = db.prepare('SELECT id, from_me, participant, message_json, timestamp FROM messages WHERE remote_jid = ? ORDER BY timestamp DESC, rowid DESC LIMIT ?');
    const pruneAgeStmt = db.prepare('DELETE FROM messages WHERE remote_jid = ? AND timestamp < ?');
    const countMessagesStmt = db.prepare('SELECT COUNT(*) AS count FROM messages WHERE remote_jid = ?');
    const pruneOldestStmt = db.prepare('DELETE FROM messages WHERE rowid IN (SELECT rowid FROM messages WHERE remote_jid = ? ORDER BY timestamp ASC, rowid ASC LIMIT ?)');
    const putLidMappingStmt = db.prepare(`
        INSERT INTO lid_mappings(pn, lid, updated_at) VALUES(?, ?, ?)
        ON CONFLICT(pn) DO UPDATE SET lid = excluded.lid, updated_at = excluded.updated_at
    `);
    const getPnByLidStmt = db.prepare('SELECT pn FROM lid_mappings WHERE lid = ?');
    const getLidByPnStmt = db.prepare('SELECT lid FROM lid_mappings WHERE pn = ?');
    const deleteLidByLidStmt = db.prepare('DELETE FROM lid_mappings WHERE lid = ? AND pn != ?');
    const putGroupMetadataStmt = db.prepare(`
        INSERT INTO group_metadata(jid, metadata_json, fetched_at) VALUES(?, ?, ?)
        ON CONFLICT(jid) DO UPDATE SET metadata_json = excluded.metadata_json, fetched_at = excluded.fetched_at
    `);
    const getGroupMetadataStmt = db.prepare('SELECT metadata_json, fetched_at FROM group_metadata WHERE jid = ?');
    const invalidateGroupMetadataStmt = db.prepare('DELETE FROM group_metadata WHERE jid = ?');
    const countContactsStmt = db.prepare('SELECT COUNT(*) AS count FROM contacts');
    const countMessagesTotalStmt = db.prepare('SELECT COUNT(*) AS count FROM messages');
    const countLidMappingsStmt = db.prepare('SELECT COUNT(*) AS count FROM lid_mappings');
    const upsertUserStmt = includeUsersTable
        ? db.prepare(`
            INSERT INTO users(id, banned, ban_reason, updated_at) VALUES(?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET banned = excluded.banned, ban_reason = excluded.ban_reason, updated_at = excluded.updated_at
        `)
        : null;
    const getUserStmt = includeUsersTable
        ? db.prepare('SELECT id, banned, ban_reason, updated_at FROM users WHERE id = ?')
        : null;
    const getAfkStmt = includeUsersTable
        ? db.prepare('SELECT id, afk, afk_reason, afk_since FROM users WHERE id = ?')
        : null;
    const ensureUserStmt = includeUsersTable
        ? db.prepare('INSERT OR IGNORE INTO users(id, banned, ban_reason, updated_at) VALUES(?, 0, NULL, ?)')
        : null;
    const setAfkStmt = includeUsersTable
        ? db.prepare('UPDATE users SET afk = 1, afk_reason = ?, afk_since = ?, updated_at = ? WHERE id = ?')
        : null;
    const clearAfkStmt = includeUsersTable
        ? db.prepare('UPDATE users SET afk = 0, afk_reason = NULL, afk_since = NULL, updated_at = ? WHERE id = ?')
        : null;
    const archiveSignedPreKeyStmt = db.prepare(`
        INSERT INTO signed_prekey_archive(key_id, public_key, private_key, signature, archived_at)
        VALUES(?, ?, ?, ?, ?)
        ON CONFLICT(key_id) DO UPDATE SET
            public_key = excluded.public_key,
            private_key = excluded.private_key,
            signature = excluded.signature,
            archived_at = excluded.archived_at
    `);
    const pruneSignedPreKeyArchiveStmt = db.prepare(`
        DELETE FROM signed_prekey_archive
        WHERE key_id NOT IN (
            SELECT key_id FROM signed_prekey_archive
            ORDER BY archived_at DESC, key_id DESC LIMIT 16
        )
    `);
    const getArchivedSignedPreKeyStmt = db.prepare(
        'SELECT key_id, public_key, private_key, signature, archived_at FROM signed_prekey_archive WHERE key_id = ?',
    );
    const listArchivedSignedPreKeysStmt = db.prepare(
        'SELECT key_id, archived_at FROM signed_prekey_archive ORDER BY key_id ASC',
    );
    const getSettingStmt = db.prepare('SELECT value FROM settings WHERE key = ?');
    const deleteSettingStmt = db.prepare('DELETE FROM settings WHERE key = ?');
    const setSettingStmt = db.prepare(`
        INSERT INTO settings(key, value, updated_at) VALUES(?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);

    try {
        const scrubRows = db.prepare(
            "SELECT id, node_json FROM raw_stanzas WHERE node_json LIKE '%passkey_request_options%' OR node_json LIKE '%dbsc_registration%' OR node_json LIKE '%passkey_prologue%' OR node_json LIKE '%webauthn_assertion%' OR node_json LIKE '%prologue_payload%' OR node_json LIKE '%pairing_handoff_proof%' OR node_json LIKE '%credential_id%'",
        ).all();
        const scrubStmt = db.prepare('UPDATE raw_stanzas SET node_json = ? WHERE id = ?');
        for (const row of scrubRows) {
            try {
                scrubStmt.run(JSON.stringify(redactPasskeyStanza(JSON.parse(row.node_json))), row.id);
            } catch {
                // Unparseable rows are left for the 500-row prune.
            }
        }
        if (scrubRows.length > 0) {
            log.info({ rows: scrubRows.length }, 'passkey material redacted from stored raw stanzas');
        }
    } catch (error) {
        log.warn({ err: error }, 'stored raw stanza passkey scrub failed');
    }

    try {
        const now = Date.now();
        db.prepare("DELETE FROM settings WHERE key LIKE 'poll-actions:%' AND updated_at < ?")
            .run(now - 7 * MILLISECONDS_PER_DAY);
        db.prepare('DELETE FROM group_metadata WHERE fetched_at < ?')
            .run(now - 90 * MILLISECONDS_PER_DAY);
        db.prepare('DELETE FROM messages WHERE timestamp < ?')
            .run(now - maxMessageAgeDays * MILLISECONDS_PER_DAY);
    } catch (error) {
        log.warn({ err: error }, 'store startup prune failed; continuing');
    }

    function pruneChat(remoteJid) {
        pruneAgeStmt.run(remoteJid, Date.now() - maxMessageAgeDays * MILLISECONDS_PER_DAY);
        const { count } = countMessagesStmt.get(remoteJid);
        const excess = count - maxMessagesPerChat;
        if (excess > 0) {
            pruneOldestStmt.run(remoteJid, excess);
        }
    }

    function upsertContact(contact) {
        if (!contact?.id) {
            return;
        }
        upsertContactStmt.run(
            contact.id,
            contact.lid ?? null,
            contact.phoneNumber ?? null,
            contact.name ?? null,
            contact.notify ?? null,
            contact.username ?? null,
            contact.verifiedName ?? null,
            Date.now(),
        );
    }

    const upsertContactsTx = db.transaction((contacts) => {
        for (const contact of contacts) {
            upsertContact(contact);
        }
    });

    const putLidMappingTx = db.transaction((mapping) => {
        const conflict = getPnByLidStmt.get(mapping.lid);
        if (conflict && conflict.pn !== mapping.pn) {
            deleteLidByLidStmt.run(mapping.lid, mapping.pn);
            lidCache.delete(`pn:${conflict.pn}`);
        }
        putLidMappingStmt.run(mapping.pn, mapping.lid, Date.now());
    });

    const runBatchTx = db.transaction((work) => {
        work();
    });

    function requireUsersTable() {
        if (!includeUsersTable) {
            throw new BotError('users-table-disabled', 'the users table is disabled');
        }
    }

    return {

        putRawStanza(rawNode) {
            if (!rawNode || typeof rawNode.tag !== 'string') {
                return false;
            }
            const node = redactTcTokenStanza(redactPasskeyStanza(rawNode));
            const nodeJson = JSON.stringify(node, function (key, value) {
                // Buffer.toJSON runs before the replacer, so read the
                // original value from the holder instead.
                const original = this[key];
                if (original instanceof Uint8Array) {
                    const bytes = Buffer.from(original);
                    return bytes.length > 256
                        ? { $bytes: bytes.subarray(0, 256).toString('base64'), truncated: bytes.length }
                        : { $bytes: bytes.toString('base64') };
                }
                return value;
            });
            putRawStanzaStmt.run(node.tag, JSON.stringify(node.attrs ?? {}), nodeJson, Date.now());
            pruneRawStanzasStmt.run();
            return true;
        },

        getRawStanzas({ tag, subtag, limit = 50 } = {}) {
            const capped = Number.isFinite(limit) ? Math.max(1, Math.min(Math.floor(limit), 500)) : 50;
            const scan = subtag ? 500 : capped;
            const rows = tag ? getRawStanzasByTagStmt.all(tag, scan) : getRawStanzasStmt.all(scan);
            const stanzas = rows.map((row) => ({
                tag: row.tag,
                attrs: JSON.parse(row.attrs_json),
                node: JSON.parse(row.node_json),
                timestamp: row.timestamp,
            }));
            if (!subtag) {
                return stanzas;
            }
            const hasSubtag = (node) => Array.isArray(node?.content)
                && node.content.some((child) => child?.tag === subtag || hasSubtag(child));
            return stanzas.filter((stanza) => hasSubtag(stanza.node)).slice(0, capped);
        },

        getMessage(key) {
            if (!key?.remoteJid || !key?.id) {
                return undefined;
            }
            const fromMe = fromMeFlag(key);
            const cacheKey = `${key.remoteJid}\n${key.id}\n${fromMe}`;
            const cached = messageCache.get(cacheKey);
            if (cached !== undefined) {
                return cached;
            }
            // A quoted key carries the quoter's fromMe, which is the
            // opposite of the stored one for the bot's own messages.
            const row = getMessageStmt.get(key.remoteJid, key.id, fromMe)
                ?? getMessageStmt.get(key.remoteJid, key.id, fromMe === 1 ? 0 : 1);
            if (!row) {
                return undefined;
            }
            const parsed = JSON.parse(row.message_json, BufferJSON.reviver);
            messageCache.set(cacheKey, parsed);
            return parsed;
        },

        hasOwnMessage(key) {
            if (!key?.remoteJid || !key?.id) {
                return false;
            }
            if (messageCache.get(`${key.remoteJid}\n${key.id}\n1`) !== undefined) {
                return true;
            }
            return getMessageStmt.get(key.remoteJid, key.id, 1) !== undefined;
        },

        putMessage(wamMessage) {
            const key = wamMessage?.key;
            if (!key?.remoteJid || !key?.id || !wamMessage.message) {
                return false;
            }
            const fromMe = fromMeFlag(key);
            if (isPlaceholderContent(wamMessage.message)) {
                const existing = messageCache.get(`${key.remoteJid}\n${key.id}\n${fromMe}`)
                    ?? (() => {
                        const row = getMessageStmt.get(key.remoteJid, key.id, fromMe);
                        return row ? JSON.parse(row.message_json, BufferJSON.reviver) : undefined;
                    })();
                if (existing && !isPlaceholderContent(existing)) {
                    return false;
                }
            }
            const json = JSON.stringify(wamMessage.message, BufferJSON.replacer);
            putMessageStmt.run(key.remoteJid, key.id, fromMe, key.participant ?? wamMessage.participant ?? null, json, messageTimestampMs(wamMessage));
            messageCache.set(`${key.remoteJid}\n${key.id}\n${fromMe}`, wamMessage.message);
            pruneChat(key.remoteJid);
            return true;
        },

        listMessages(remoteJid, limit = 100) {
            if (typeof remoteJid !== 'string' || remoteJid === '') {
                return [];
            }
            const capped = Number.isFinite(limit) ? Math.max(1, Math.min(Math.floor(limit), 200)) : 100;
            const rows = listMessagesStmt.all(remoteJid, capped);
            return rows.map((row) => {
                const message = JSON.parse(row.message_json, BufferJSON.reviver);
                const key = {
                    remoteJid,
                    id: row.id,
                    fromMe: row.from_me === 1,
                };
                if (row.participant) {
                    key.participant = row.participant;
                }
                const rebuilt = {
                    key,
                    message,
                    messageTimestamp: Math.floor(row.timestamp / 1000),
                };
                if (row.participant) {
                    rebuilt.participant = row.participant;
                }
                return rebuilt;
            });
        },

        upsertContact,

        upsertContacts(contacts) {
            if (contacts.length > 0) {
                upsertContactsTx(contacts);
            }
        },

        getContact(id) {
            const row = getContactStmt.get(id);
            return row ? contactFromRow(row) : undefined;
        },

        upsertLabel(label) {
            if (!label?.id) {
                return false;
            }
            const deleted = label.deleted === true ? 1 : 0;
            if (deleted === 0) {
                const existing = getLabelStmt.get(label.id);
                if ((!existing || existing.deleted === 1) && countLabelsStmt.get().count >= MAX_LABELS) {
                    log.warn({ labelId: label.id }, 'label rejected: label cap reached');
                    return false;
                }
            }
            upsertLabelStmt.run(
                label.id,
                label.name ?? '',
                label.color ?? 0,
                deleted,
                label.predefinedId == null ? null : String(label.predefinedId),
                Date.now(),
            );
            return true;
        },

        getLabel(id) {
            const row = getLabelStmt.get(id);
            return row ? labelFromRow(row) : undefined;
        },

        getLabels() {
            return getLabelsStmt.all().map(labelFromRow);
        },

        setLabelAssociation(association, type) {
            if (!association?.chatId || !association?.labelId) {
                return;
            }
            const messageId = association.messageId ?? '';
            if (type === 'remove') {
                removeAssociationStmt.run(association.chatId, messageId, association.labelId);
            } else {
                addAssociationStmt.run(association.chatId, messageId, association.labelId);
            }
        },

        getLabelAssociations(chatId) {
            return getAssociationsStmt.all(chatId).map((row) => ({
                chatId: row.chat_id,
                messageId: row.message_id,
                labelId: row.label_id,
            }));
        },

        putLidMapping(mapping) {
            if (!mapping?.pn || !mapping?.lid) {
                return false;
            }
            putLidMappingTx(mapping);
            lidCache.set(`pn:${mapping.pn}`, mapping.lid);
            lidCache.set(`lid:${mapping.lid}`, mapping.pn);
            return true;
        },

        getPNForLID(lid) {
            const cached = lidCache.get(`lid:${lid}`);
            if (cached !== undefined) {
                return cached;
            }
            const row = getPnByLidStmt.get(lid);
            if (!row) {
                return null;
            }
            lidCache.set(`lid:${lid}`, row.pn);
            lidCache.set(`pn:${row.pn}`, lid);
            return row.pn;
        },

        getLIDForPN(pn) {
            const cached = lidCache.get(`pn:${pn}`);
            if (cached !== undefined) {
                return cached;
            }
            const row = getLidByPnStmt.get(pn);
            if (!row) {
                return null;
            }
            lidCache.set(`pn:${pn}`, row.lid);
            lidCache.set(`lid:${row.lid}`, pn);
            return row.lid;
        },

        getGroupMetadata(jid) {
            const row = getGroupMetadataStmt.get(jid);
            if (!row || row.fetched_at + groupMetadataTtlMs <= Date.now()) {
                return undefined;
            }
            return JSON.parse(row.metadata_json, BufferJSON.reviver);
        },

        getStaleGroupMetadata(jid) {
            const row = getGroupMetadataStmt.get(jid);
            if (!row) {
                return undefined;
            }
            return JSON.parse(row.metadata_json, BufferJSON.reviver);
        },

        putGroupMetadata(metadata) {
            if (!metadata?.id) {
                return false;
            }
            putGroupMetadataStmt.run(metadata.id, JSON.stringify(metadata, BufferJSON.replacer), Date.now());
            return true;
        },

        invalidateGroupMetadata(jid) {
            invalidateGroupMetadataStmt.run(jid);
        },

        getUser(id) {
            requireUsersTable();
            const row = getUserStmt.get(id);
            if (!row) {
                return undefined;
            }
            return {
                id: row.id,
                banned: row.banned === 1,
                banReason: row.ban_reason,
                updatedAt: row.updated_at,
            };
        },

        setUserBan(id, banned, reason) {
            requireUsersTable();
            upsertUserStmt.run(id, banned ? 1 : 0, reason ?? null, Date.now());
        },

        isUserBanned(id) {
            requireUsersTable();
            const row = getUserStmt.get(id);
            return row?.banned === 1;
        },

        getAfk(id) {
            requireUsersTable();
            const row = getAfkStmt.get(id);
            if (!row) {
                return undefined;
            }
            return {
                id: row.id,
                afk: row.afk === 1,
                reason: row.afk_reason,
                since: row.afk_since,
            };
        },

        setAfk(id, reason) {
            requireUsersTable();
            const now = Date.now();
            ensureUserStmt.run(id, now);
            setAfkStmt.run(reason ?? null, now, now, id);
        },

        clearAfk(id) {
            requireUsersTable();
            clearAfkStmt.run(Date.now(), id);
        },

        getSetting(key) {
            const row = getSettingStmt.get(key);
            return row?.value;
        },

        setSetting(key, value) {
            setSettingStmt.run(key, value, Date.now());
        },

        deleteSetting(key) {
            deleteSettingStmt.run(key);
        },

        getCounts() {
            return {
                contacts: countContactsStmt.get().count,
                labels: countLabelsTotalStmt.get().count,
                messages: countMessagesTotalStmt.get().count,
                lidMappings: countLidMappingsStmt.get().count,
            };
        },

        archiveSignedPreKey(entry) {
            if (!Number.isInteger(entry?.keyId) || entry.keyId < 0
                || !entry.publicKey || !entry.privateKey || !entry.signature) {
                return false;
            }
            archiveSignedPreKeyStmt.run(
                entry.keyId,
                entry.publicKey,
                entry.privateKey,
                entry.signature,
                Date.now(),
            );
            pruneSignedPreKeyArchiveStmt.run();
            return true;
        },

        getArchivedSignedPreKey(keyId) {
            const row = getArchivedSignedPreKeyStmt.get(keyId);
            if (!row) {
                return undefined;
            }
            return {
                keyId: row.key_id,
                publicKey: row.public_key,
                privateKey: row.private_key,
                signature: row.signature,
                archivedAt: row.archived_at,
            };
        },

        listArchivedSignedPreKeys() {
            return listArchivedSignedPreKeysStmt.all().map((row) => ({
                keyId: row.key_id,
                archivedAt: row.archived_at,
            }));
        },

        transact(work) {
            runBatchTx(work);
        },

        close() {
            db.close();
        },
    };
}
