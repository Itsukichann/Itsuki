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
        found.push({ jid: attrs.jid ?? attrs.participant ?? '', username: attrs.username });
    }
    const children = Array.isArray(node.content) ? node.content : [];
    for (const child of children) {
        collectUsernames(child, found);
    }
}

/**
 * List group participants who have a WhatsApp username.
 * Baileys drops the username attribute from group metadata,
 * so this reads it from the raw stanza capture after a fresh
 * metadata fetch.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {object} [opts.suki] - Baileys socket.
 * @param {object} [opts.store] - Store holding raw stanzas.
 */
export async function runUsernames(m, { suki, store }) {
    await suki.groupMetadata(m.chat);
    const stanzas = store.getRawStanzas({ tag: 'iq', limit: 50 });
    const found = [];
    for (const stanza of stanzas) {
        const text = JSON.stringify(stanza.node);
        if (!text.includes(m.chat) || !text.includes('username')) {
            continue;
        }
        collectUsernames(stanza.node, found);
        if (found.length > 0) {
            break;
        }
    }
    if (found.length === 0) {
        await m.reply('Belum ada peserta grup ini yang punya username, atau stanza metadata-nya belum tertangkap.');
        return;
    }
    const lines = found.map((entry) => `@${entry.username}`);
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
