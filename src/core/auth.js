/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { makeCacheableSignalKeyStore, useSqliteAuthState } from '@whiskeysockets/baileys';
import { createIdentityAlert } from '../lib/identity-alert.js';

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
 * @param {(alert: { id: string, fingerprint: string }) => void} [options.onIdentityChange] - Peer identity-key replacement notice.
 * @param {(seen: { id: string, fingerprint: string }) => void} [options.onIdentityFirstSeen] - First-seen peer identity, for pinning.
 * @param {object} [options.syncdMissingKey] - Missing app-state sync key watcher wrapping the store.
 * @param {object} [options.syncdKeyShareGuard] - No-overwrite guard for app-state sync keys; outermost so a rejected share never clears a missing-key request.
 * @returns {Promise<AuthHandle>} The auth state, save, and close.
 */
export async function createAuthState({ dbPath, logger, onIdentityChange, onIdentityFirstSeen, syncdMissingKey, syncdKeyShareGuard }) {
    const { state, saveCreds, close } = await useSqliteAuthState({ dbPath });
    const cached = makeCacheableSignalKeyStore(state.keys, logger);
    const watched = onIdentityChange || onIdentityFirstSeen
        ? createIdentityAlert({ onChange: onIdentityChange, onFirstSeen: onIdentityFirstSeen, logger }).wrapKeys(cached)
        : cached;
    const missingWatched = syncdMissingKey ? syncdMissingKey.wrapKeys(watched) : watched;
    const keys = syncdKeyShareGuard ? syncdKeyShareGuard.wrapKeys(missingWatched) : missingWatched;
    return {
        state: { creds: state.creds, keys },
        saveCreds,
        close,
    };
}
