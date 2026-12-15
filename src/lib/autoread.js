/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

export const AUTOREAD_SETTING_KEY = 'autoread';

/**
 * Whether autoread is enabled. A missing setting, a missing store,
 * or a failed read all mean off, so a broken settings layer can
 * never turn receipts on by itself.
 *
 * @param {import('../store/index.js').StoreHandle} [store] - Own store facade.
 * @returns {boolean} True only when the stored value is '1'.
 */
export function isAutoreadEnabled(store) {
    try {
        return store?.getSetting?.(AUTOREAD_SETTING_KEY) === '1';
    } catch {
        return false;
    }
}

/**
 * Persist the autoread switch. Throws when the store cannot take
 * settings, so the command can report the failure instead of
 * claiming success.
 *
 * @param {import('../store/index.js').StoreHandle} [store] - Own store facade.
 * @param {boolean} enabled - True to turn autoread on.
 */
export function setAutoreadEnabled(store, enabled) {
    if (typeof store?.setSetting !== 'function') {
        throw new Error('store settings are unavailable');
    }
    store.setSetting(AUTOREAD_SETTING_KEY, enabled ? '1' : '0');
}
