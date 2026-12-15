/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

function formatDuration(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const parts = [];
    if (hours > 0) {
        parts.push(`${hours} jam`);
    }
    if (minutes > 0) {
        parts.push(`${minutes} menit`);
    }
    if (seconds > 0 || parts.length === 0) {
        parts.push(`${seconds} detik`);
    }
    return parts.join(' ');
}

function safeCall(call) {
    try {
        return call();
    } catch {
        return undefined;
    }
}

function findAfkByIdentity(store, ids) {
    const tried = new Set();
    const queue = [...ids];
    while (queue.length > 0) {
        const id = queue.shift();
        if (typeof id !== 'string' || tried.has(id)) {
            continue;
        }
        tried.add(id);
        const record = safeCall(() => store.getAfk(id));
        if (record?.afk) {
            return { id, record };
        }
        const pn = safeCall(() => store.getPNForLID(id));
        if (typeof pn === 'string') {
            queue.push(pn);
        }
        const lid = safeCall(() => store.getLIDForPN(id));
        if (typeof lid === 'string') {
            queue.push(lid);
        }
    }
    return undefined;
}

/**
 * AFK hook consumed by the router before prefix parsing. It
 * never stops routing. When the sender is AFK, any message
 * clears the state and reports the duration. When a message
 * mentions an AFK user, one notice is sent per mentioned user.
 * The `.afk` command itself is exempt from this hook by the
 * router, so `.afk off` still reports its own duration.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} runtime - Handles passed by the router.
 * @param {import('../../store/index.js').StoreHandle} runtime.store - Own store facade.
 * @returns {Promise<void>}
 */
export async function checkAfkMention(m, { store }) {
    const own = findAfkByIdentity(store, [m.sender, m.senderLid]);
    if (own) {
        store.clearAfk(own.id);
        const age = Date.now() - (own.record.since ?? Date.now());
        await m.reply(`Selamat datang kembali! Kamu AFK selama ${formatDuration(age)}.`);
    }
    const noticed = new Set();
    for (const mentioned of m.mentions ?? []) {
        if (mentioned === m.sender || mentioned === m.senderLid) {
            continue;
        }
        const found = findAfkByIdentity(store, [mentioned]);
        if (!found || noticed.has(found.id)) {
            continue;
        }
        noticed.add(found.id);
        const age = Date.now() - (found.record.since ?? Date.now());
        const reason = found.record.reason ? `: ${found.record.reason}` : '';
        await m.reply({
            text: `Yang kamu mention sedang AFK${reason} (sudah ${formatDuration(age)}).`,
            mentions: [found.id],
        });
    }
}

/**
 * Set or clear AFK state. `.afk [reason]` sets AFK with an
 * optional reason; `.afk off` clears it and reports the
 * duration. State persists in the users table, so it survives
 * restarts.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results and runtime handles.
 * @param {import('../../store/index.js').StoreHandle} opts.store - Own store facade.
 * @param {string} opts.text - Text after the command.
 */
export default {
    name: 'afk',
    aliases: [],
    description: 'Atur atau matikan status AFK.',
    category: 'general',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 0,
    async run(m, { store, text }) {
        const key = m.sender ?? m.senderLid;
        if (key === undefined) {
            await m.reply('Tidak dapat menentukan identitasmu.');
            return;
        }
        if (text.trim().toLowerCase() === 'off') {
            const current = findAfkByIdentity(store, [key]);
            if (!current) {
                await m.reply('Kamu tidak sedang AFK.');
                return;
            }
            store.clearAfk(current.id);
            const age = Date.now() - (current.record.since ?? Date.now());
            await m.reply(`Kamu sudah tidak AFK lagi. AFK selama ${formatDuration(age)}.`);
            return;
        }
        const reason = text.trim();
        store.setAfk(key, reason === '' ? undefined : reason);
        await m.reply(reason === '' ? 'Kamu sekarang AFK.' : `Kamu sekarang AFK: ${reason}`);
    },
};
