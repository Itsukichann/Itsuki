/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * App-state (syncd) chat mutations through Baileys chatModify.
 * Baileys 7.2.4 chat-utils builds these patches: archive
 * (regular_low v3), pin_v1 (regular_low v5), mute
 * (regular_high v2), markChatAsRead (regular_low v3), and
 * star (regular_low v2), matching WA Web ArchiveChatSync,
 * PinChatSync, MuteChatSync, and MarkChatAsReadSync.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Chat JID to mutate.
 * @param {object} store - Bot store for last-message lookup.
 * @param {object} [fallbackMessage] - Current message when the
 * store has none for the chat.
 * @returns {object} Mutation helpers bound to one chat.
 */
export function appState(suki, jid, store, fallbackMessage) {
    const lastMessages = () => {
        const stored = store?.listMessages?.(jid, 1) ?? [];
        if (stored.length > 0) {
            return stored;
        }
        return fallbackMessage ? [fallbackMessage] : [];
    };
    return {
        archive: (archived) => suki.chatModify({ archive: archived, lastMessages: lastMessages() }, jid),
        pin: (pinned) => suki.chatModify({ pin: pinned }, jid),
        mute: (hours) => suki.chatModify({
            mute: hours === null ? null : Math.floor(Date.now() / 1000) + Math.round(hours * 3600),
        }, jid),
        read: (read) => suki.chatModify({ markRead: read, lastMessages: lastMessages() }, jid),
        star: (key, starred) => suki.chatModify({
            star: { messages: [{ id: key.id, fromMe: !!key.fromMe }], star: starred },
        }, jid),
    };
}
