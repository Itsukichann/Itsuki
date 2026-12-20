/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * SQLite schema for the own store. Cooldown and anti-spam counters
 * stay in memory only; they are per-process state and are never
 * persisted, so they have no table here.
 */

export const SETTINGS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS settings(
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);
`;

export const STORE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS contacts(
    id TEXT PRIMARY KEY,
    lid TEXT,
    phone_number TEXT,
    name TEXT,
    notify TEXT,
    username TEXT,
    verified_name TEXT,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS labels(
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    color INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    predefined_id TEXT,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS label_associations(
    chat_id TEXT NOT NULL,
    message_id TEXT NOT NULL DEFAULT '',
    label_id TEXT NOT NULL,
    PRIMARY KEY(chat_id, message_id, label_id)
);
CREATE TABLE IF NOT EXISTS messages(
    remote_jid TEXT NOT NULL,
    id TEXT NOT NULL,
    from_me INTEGER NOT NULL,
    participant TEXT,
    message_json TEXT NOT NULL,
    timestamp INTEGER NOT NULL,
    PRIMARY KEY(remote_jid, id, from_me)
);
CREATE TABLE IF NOT EXISTS lid_mappings(
    pn TEXT PRIMARY KEY,
    lid TEXT NOT NULL UNIQUE,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS lid_mappings_by_lid ON lid_mappings(lid);
CREATE TABLE IF NOT EXISTS raw_stanzas(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tag TEXT NOT NULL,
    attrs_json TEXT NOT NULL,
    node_json TEXT NOT NULL,
    timestamp INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS raw_stanzas_by_tag ON raw_stanzas(tag, id);
CREATE TABLE IF NOT EXISTS group_metadata(
    jid TEXT PRIMARY KEY,
    metadata_json TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS signed_prekey_archive(
    key_id INTEGER PRIMARY KEY,
    public_key TEXT NOT NULL,
    private_key TEXT NOT NULL,
    signature TEXT NOT NULL,
    archived_at INTEGER NOT NULL
);
`;

export const USERS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users(
    id TEXT PRIMARY KEY,
    banned INTEGER NOT NULL DEFAULT 0,
    ban_reason TEXT,
    afk INTEGER NOT NULL DEFAULT 0,
    afk_reason TEXT,
    afk_since INTEGER,
    updated_at INTEGER NOT NULL
);
`;

const USERS_AFK_COLUMNS = [
    ['afk', 'INTEGER NOT NULL DEFAULT 0'],
    ['afk_reason', 'TEXT'],
    ['afk_since', 'INTEGER'],
];

/**
 * Add the AFK columns to a users table created before they
 * existed. Existing rows keep their ban state and timestamps;
 * each column is added only when missing.
 *
 * @param {import('better-sqlite3').Database} db - Open handle.
 */
function migrateUsersTable(db) {
    const existing = new Set(
        db.prepare('PRAGMA table_info(users)').all().map((column) => column.name),
    );
    for (const [name, definition] of USERS_AFK_COLUMNS) {
        if (!existing.has(name)) {
            db.exec(`ALTER TABLE users ADD COLUMN ${name} ${definition}`);
        }
    }
}

/**
 * Add the participant column to a messages table created before
 * it existed. Existing rows keep their content and timestamps;
 * the column stays empty for them.
 *
 * @param {import('better-sqlite3').Database} db - Open handle.
 */
function migrateMessagesTable(db) {
    const existing = new Set(
        db.prepare('PRAGMA table_info(messages)').all().map((column) => column.name),
    );
    if (!existing.has('participant')) {
        db.exec('ALTER TABLE messages ADD COLUMN participant TEXT');
    }
}

/**
 * Create the store tables on an open handle. The users table is
 * created only when requested, so it stays separable from the
 * tables above.
 *
 * @param {import('better-sqlite3').Database} db - Open handle.
 * @param {object} [options]
 * @param {boolean} [options.includeUsersTable=true] - Create the users table.
 */
export function initializeSchema(db, { includeUsersTable = true } = {}) {
    db.exec(STORE_SCHEMA_SQL);
    db.exec(SETTINGS_SCHEMA_SQL);
    migrateMessagesTable(db);
    if (includeUsersTable) {
        db.exec(USERS_SCHEMA_SQL);
        migrateUsersTable(db);
    }
}
