/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    createCipheriv,
    createDecipheriv,
    hkdfSync,
    randomBytes,
} from 'node:crypto';

/**
 * At-rest database key derivation, mock only. Baileys 7.2.4
 * was checked first: it exports hkdf/getMediaKeys for media
 * keys, but no at-rest store encryption API, and the bot
 * store is plain better-sqlite3. This module therefore only
 * proves the shape a future at-rest layer would need: one
 * master key, HKDF-SHA256 domain separation per table and
 * column, AES-256-GCM per value with table/column/row bound
 * as AAD. It never opens, reads, or writes any real database
 * or key file; the self-test uses a throwaway master key.
 */

const INFO_PREFIX = 'itsuki-at-rest-db-v1';

/**
 * @param {Buffer} masterKey - 32-byte master key (mock in tests).
 * @param {string} table - Table name bound into the domain.
 * @param {string} column - Column name bound into the domain.
 * @returns {Buffer} 32-byte per-column key.
 */
export function deriveColumnKey(masterKey, table, column) {
    if (!Buffer.isBuffer(masterKey) || masterKey.length !== 32) {
        throw new Error('masterKey must be 32 bytes');
    }
    if (!table || !column) {
        throw new Error('table and column are required');
    }
    return Buffer.from(hkdfSync(
        'sha256',
        masterKey,
        Buffer.alloc(0),
        `${INFO_PREFIX}/${table}/${column}`,
        32,
    ));
}

function aadOf(table, column, rowId) {
    return Buffer.from(`${INFO_PREFIX}/${table}/${column}/${rowId}`, 'utf8');
}

/**
 * Seal one mock cell value.
 *
 * @param {Buffer} masterKey - 32-byte master key.
 * @param {{table: string, column: string, rowId: string, value: string}} cell - Cell to seal.
 * @returns {{nonce: Buffer, ciphertext: Buffer, tag: Buffer}} Sealed cell.
 */
export function sealCell(masterKey, { table, column, rowId, value }) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv(
        'aes-256-gcm',
        deriveColumnKey(masterKey, table, column),
        nonce,
    );
    cipher.setAAD(aadOf(table, column, rowId));
    const ciphertext = Buffer.concat([
        cipher.update(String(value), 'utf8'),
        cipher.final(),
    ]);
    return { nonce, ciphertext, tag: cipher.getAuthTag() };
}

/**
 * Open a sealed mock cell; any table/column/row mismatch or
 * tampering fails GCM authentication.
 *
 * @param {Buffer} masterKey - 32-byte master key.
 * @param {{table: string, column: string, rowId: string}} cell - Cell identity.
 * @param {{nonce: Buffer, ciphertext: Buffer, tag: Buffer}} sealed - Sealed cell.
 * @returns {string} Plaintext value.
 */
export function openCell(masterKey, { table, column, rowId }, sealed) {
    const decipher = createDecipheriv(
        'aes-256-gcm',
        deriveColumnKey(masterKey, table, column),
        sealed.nonce,
    );
    decipher.setAAD(aadOf(table, column, rowId));
    decipher.setAuthTag(sealed.tag);
    return Buffer.concat([
        decipher.update(sealed.ciphertext),
        decipher.final(),
    ]).toString('utf8');
}

/**
 * @returns {object} Mock roundtrip and separation results.
 */
export function atRestDbSelfTest() {
    const masterKey = randomBytes(32);
    const cell = { table: 'messages', column: 'body', rowId: 'mock-1' };
    const sealed = sealCell(masterKey, { ...cell, value: 'mock-row-value' });
    const roundtripOk = openCell(masterKey, cell, sealed) === 'mock-row-value';
    const rejects = (identity, key = masterKey) => {
        try {
            openCell(key, identity, sealed);
            return false;
        } catch {
            return true;
        }
    };
    return {
        roundtripOk,
        wrongTableRejected: rejects({ ...cell, table: 'contacts' }),
        wrongColumnRejected: rejects({ ...cell, column: 'caption' }),
        wrongRowRejected: rejects({ ...cell, rowId: 'mock-2' }),
        wrongMasterRejected: rejects(cell, randomBytes(32)),
        columnKeysSeparated: !deriveColumnKey(masterKey, 'messages', 'body')
            .equals(deriveColumnKey(masterKey, 'messages', 'caption')),
        sealedBytes: sealed.ciphertext.length,
    };
}
