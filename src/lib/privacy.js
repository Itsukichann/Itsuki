/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Privacy categories exposed by Baileys, with the values each
 * update method accepts. The value sets differ per category:
 * online only follows last seen or shows everyone, readreceipts
 * is on/off, calladd knows known callers, and messages cannot
 * be hidden from everyone. Setting contact_blacklist only picks
 * that mode; editing its exception list is not offered here.
 */
export const PRIVACY_CATEGORIES = {
    last: {
        label: 'Terakhir dilihat',
        method: 'updateLastSeenPrivacy',
        values: ['all', 'contacts', 'contact_blacklist', 'none'],
    },
    online: {
        label: 'Online',
        method: 'updateOnlinePrivacy',
        values: ['all', 'match_last_seen'],
    },
    profile: {
        label: 'Foto profil',
        method: 'updateProfilePicturePrivacy',
        values: ['all', 'contacts', 'contact_blacklist', 'none'],
    },
    status: {
        label: 'Status',
        method: 'updateStatusPrivacy',
        values: ['all', 'contacts', 'contact_blacklist', 'none'],
    },
    groupadd: {
        label: 'Ditambahkan ke grup',
        method: 'updateGroupsAddPrivacy',
        values: ['all', 'contacts', 'contact_blacklist'],
    },
    readreceipts: {
        label: 'Tanda dibaca',
        method: 'updateReadReceiptsPrivacy',
        values: ['all', 'none'],
    },
    calladd: {
        label: 'Panggilan',
        method: 'updateCallPrivacy',
        values: ['all', 'known'],
    },
    messages: {
        label: 'Pesan',
        method: 'updateMessagesPrivacy',
        values: ['all', 'contacts'],
    },
};

/**
 * Fetch the account privacy settings fresh from the server.
 *
 * @param {object} suki - Baileys socket.
 * @returns {Promise<Record<string, string>>} Category name to value.
 */
export async function fetchPrivacy(suki) {
    const settings = await suki.fetchPrivacySettings(true);
    return settings && typeof settings === 'object' ? settings : {};
}

/**
 * Update one privacy category through its Baileys update method,
 * then read the settings back so the caller reports the value
 * the server holds, not only the value that was requested.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} category - Key of PRIVACY_CATEGORIES.
 * @param {string} value - Value valid for that category.
 * @returns {Promise<string | undefined>} Value read back for the category.
 */
export async function updatePrivacy(suki, category, value) {
    const entry = PRIVACY_CATEGORIES[category];
    await suki[entry.method](value);
    const settings = await fetchPrivacy(suki);
    return settings[category];
}
