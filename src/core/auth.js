/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { makeCacheableSignalKeyStore, useSqliteAuthState } from '@whiskeysockets/baileys';

/**
 * @typedef {object} AuthHandle
 * @property {import('@whiskeysockets/baileys').AuthenticationState} state - Creds plus the cache-wrapped key store.
 * @property {() => Promise<void>} saveCreds - Persist the in-memory credentials.
 * @property {() => void} close - Close the underlying SQLite handle.
 */

/**
 * Create the SQLite-backed auth state. Baileys applies its own
 * transaction capability to the key store inside `makeWASocket`;
 * this module adds only the in-memory cache wrap, never a second
 * transaction layer.
 *
 * @param {object} options
 * @param {string} options.dbPath - SQLite file holding creds and Signal keys.
 * @param {import('pino').Logger} options.logger - Logger for cache traces.
 * @returns {Promise<AuthHandle>} The auth state, save, and close.
 */
export async function createAuthState({ dbPath, logger }) {
    const { state, saveCreds, close } = await useSqliteAuthState({ dbPath });
    const keys = makeCacheableSignalKeyStore(state.keys, logger);
    return {
        state: { creds: state.creds, keys },
        saveCreds,
        close,
    };
}
