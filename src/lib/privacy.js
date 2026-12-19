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
 * be hidden from everyone. The status category is the about
 * text, not status posts. Categories whose values include
 * contact_blacklist also carry an exception list, handled by
 * the functions below.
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
        label: 'Tentang (about)',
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

/**
 * Categories that carry a contact_blacklist exception list.
 * The pix category also has one in WA Web, but the bot does
 * not expose pix privacy at all.
 */
export const PRIVACY_EXCEPTION_CATEGORIES = ['last', 'profile', 'status', 'groupadd'];

/**
 * Exception lists have no Baileys API: its privacy methods only
 * send a category name and value. The stanza shapes come from
 * WA Web. Reading is WAWebQueryPrivacyDisallowedListLidJob and
 * its PN twin: an iq get with xmlns privacy carrying
 * privacy/list with name and value contact_blacklist, plus
 * addressing_mode lid on the privacy node in LID mode. The
 * response list node carries a dhash and user children; LID
 * mode users carry the LID as jid with pn_jid or username
 * beside it, PN mode users carry the PN jid with an optional
 * lid attribute. An empty list answers with a bare privacy
 * node and no addressing_mode, so the mode is the requested
 * one, never read back from the response: deriving it there
 * fell back to the PN write form, which the server rejects
 * with iq error 400 on a LID-migrated account (live
 * 2026-12-19). Writing is WAWebSetPrivacyJob: an iq set
 * carrying privacy/category with name, value contact_blacklist
 * and the current dhash, with user children holding an add or
 * remove action. A stale dhash answers 409, which WA Web
 * handles by resyncing the list before retrying.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} category - Exception category name.
 * @param {boolean} lidMode - Read the list in LID addressing mode.
 * @returns {Promise<{mode: string, dhash: string | undefined, users: Array<{jid: string, pnJid: string | undefined, username: string | undefined}>}>} Parsed list.
 */
async function fetchExceptionList(suki, category, lidMode) {
    const result = await suki.query({
        tag: 'iq',
        attrs: {
            id: suki.generateMessageTag(),
            type: 'get',
            to: 's.whatsapp.net',
            xmlns: 'privacy',
        },
        content: [{
            tag: 'privacy',
            attrs: lidMode ? { addressing_mode: 'lid' } : {},
            content: [{ tag: 'list', attrs: { name: category, value: 'contact_blacklist' } }],
        }],
    });
    const privacy = (result?.content ?? []).find((node) => node?.tag === 'privacy');
    const list = (privacy?.content ?? []).find((node) => node?.tag === 'list');
    const users = [];
    for (const node of list?.content ?? []) {
        if (node?.tag !== 'user' || !node.attrs?.jid) {
            continue;
        }
        users.push({
            jid: node.attrs.jid,
            pnJid: node.attrs.pn_jid ?? (node.attrs.jid.endsWith('@s.whatsapp.net') ? node.attrs.jid : undefined),
            username: node.attrs.username,
        });
    }
    return {
        mode: lidMode ? 'lid' : 'pn',
        dhash: list?.attrs?.dhash,
        users,
    };
}

/**
 * Fetch one category exception list, LID mode first like WA
 * Web, falling back to the PN form when the LID read fails.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} category - Exception category name.
 * @returns {Promise<{mode: string, dhash: string | undefined, users: Array<object>}>} Parsed list.
 */
export async function fetchPrivacyExceptions(suki, category) {
    try {
        return await fetchExceptionList(suki, category, true);
    } catch {
        return fetchExceptionList(suki, category, false);
    }
}

/**
 * Resolve a target JID to its PN and LID forms through the
 * store mapping first, then the Baileys mapping store.
 *
 * @param {object} suki - Baileys socket.
 * @param {object} [store] - Bot store with LID/PN lookups.
 * @param {string} jid - Target user JID, either form.
 * @returns {Promise<{pnJid: string | undefined, lidJid: string | undefined}>} Known forms.
 */
async function resolveTarget(suki, store, jid) {
    const mapping = suki.signalRepository?.lidMapping;
    if (jid.endsWith('@lid')) {
        const pnJid = store?.getPNForLID?.(jid)
            ?? await mapping?.getPNForLID?.(jid).catch(() => null)
            ?? undefined;
        return { pnJid: pnJid || undefined, lidJid: jid };
    }
    const lidJid = store?.getLIDForPN?.(jid)
        ?? await mapping?.getLIDForPN?.(jid).catch(() => null)
        ?? undefined;
    return { pnJid: jid, lidJid: lidJid || undefined };
}

/**
 * Add or remove users on one category exception list. The set
 * stanza also selects contact_blacklist as the category value,
 * matching WA Web, so adding the first exception turns the
 * mode on. On a 409 dhash conflict the list is refetched and
 * the write retried once. The list is read back afterwards so
 * the caller reports what the server holds.
 *
 * @param {object} suki - Baileys socket.
 * @param {object} [store] - Bot store with LID/PN lookups.
 * @param {string} category - Exception category name.
 * @param {'add' | 'remove'} action - List action.
 * @param {string[]} targets - Target user JIDs, either form.
 * @returns {Promise<{mode: string, dhash: string | undefined, users: Array<object>}>} List read back after the write.
 */
export async function updatePrivacyExceptions(suki, store, category, action, targets) {
    const resolved = [];
    for (const target of targets) {
        resolved.push(await resolveTarget(suki, store, target));
    }
    for (let attempt = 0; attempt < 2; attempt++) {
        const current = await fetchPrivacyExceptions(suki, category);
        const userNodes = resolved.map(({ pnJid, lidJid }) => {
            if (current.mode === 'lid') {
                if (!lidJid || !pnJid) {
                    throw new Error('privacy-exception-unresolved-lid');
                }
                return { tag: 'user', attrs: { action, jid: lidJid, pn_jid: pnJid } };
            }
            if (!pnJid) {
                throw new Error('privacy-exception-unresolved-pn');
            }
            return { tag: 'user', attrs: { action, jid: pnJid } };
        });
        let result;
        try {
            result = await suki.query({
                tag: 'iq',
                attrs: {
                    id: suki.generateMessageTag(),
                    type: 'set',
                    to: 's.whatsapp.net',
                    xmlns: 'privacy',
                },
                content: [{
                    tag: 'privacy',
                    attrs: current.mode === 'lid' ? { addressing_mode: 'lid' } : {},
                    content: [{
                        tag: 'category',
                        attrs: { name: category, value: 'contact_blacklist', dhash: current.dhash ?? 'none' },
                        content: userNodes,
                    }],
                }],
            });
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            if (code === 409 && attempt === 0) {
                continue;
            }
            throw new Error(`privacy-exception-error-${code || 'unknown'}`);
        }
        const privacy = (result?.content ?? []).find((node) => node?.tag === 'privacy');
        const categoryNode = (privacy?.content ?? []).find((node) => node?.tag === 'category');
        if (categoryNode?.attrs?.value === 'error') {
            const errorNode = (categoryNode.content ?? []).find((node) => node?.tag === 'error');
            const code = Number(errorNode?.attrs?.code) || 0;
            if (code === 409 && attempt === 0) {
                continue;
            }
            throw new Error(`privacy-exception-error-${code || 'unknown'}`);
        }
        return fetchPrivacyExceptions(suki, category);
    }
    throw new Error('privacy-exception-conflict');
}
