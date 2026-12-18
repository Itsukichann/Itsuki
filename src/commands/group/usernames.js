/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

function collectUsernames(node, found) {
    if (!node || typeof node !== 'object') {
        return;
    }
    const attrs = node.attrs ?? {};
    if (attrs.username) {
        found.push(attrs.username);
    }
    const children = Array.isArray(node.content) ? node.content : [];
    for (const child of children) {
        collectUsernames(child, found);
    }
}

function stanzaUsernames(store, chat) {
    const found = [];
    for (const stanza of store.getRawStanzas({ tag: 'iq', limit: 50 })) {
        const text = JSON.stringify(stanza.node);
        if (!text.includes(chat) || !text.includes('username')) {
            continue;
        }
        collectUsernames(stanza.node, found);
        if (found.length > 0) {
            break;
        }
    }
    return found;
}

/**
 * List group participants who have a WhatsApp username.
 * Baileys 7.2.4 maps participant_username into group metadata,
 * so usernames come from there first, then from fetchUsernames,
 * with the raw stanza capture as a last fallback.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {object} [opts.suki] - Baileys socket.
 * @param {object} [opts.store] - Store holding raw stanzas.
 */
export async function runUsernames(m, { suki, store }) {
    const metadata = await suki.groupMetadata(m.chat);
    const participants = metadata?.participants ?? [];
    let found = participants
        .map((participant) => participant.username)
        .filter((username) => typeof username === 'string' && username !== '');
    if (found.length === 0 && typeof suki.fetchUsernames === 'function') {
        const jids = participants.map((participant) => participant.id).filter(Boolean);
        if (jids.length > 0) {
            const fetched = await suki.fetchUsernames(...jids).catch(() => []);
            found = fetched
                .map((entry) => entry.username)
                .filter((username) => typeof username === 'string' && username !== '');
        }
    }
    if (found.length === 0 && store?.getRawStanzas) {
        found = stanzaUsernames(store, m.chat);
    }
    const usernames = [...new Set(found)];
    if (usernames.length === 0) {
        await m.reply('Belum ada peserta grup ini yang punya username.');
        return;
    }
    const lines = usernames.map((username) => `@${username}`);
    await m.reply(`Username peserta grup ini:\n${lines.join('\n')}`);
}

export default {
    name: 'usernames',
    description: 'Lihat username WhatsApp peserta grup ini.',
    category: 'group',
    groupOnly: true,
    admin: false,
    cooldown: 10000,
    run: runUsernames,
};
