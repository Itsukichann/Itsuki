/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

const MIN_MINUTES = 10;
const MAX_MINUTES = 14 * 24 * 60;
const SETTING_KEY = 'scheduled-messages';
const USAGE = [
    'Pakai: .schedule <menit> <teks>',
    'Reply gambar/video lalu .schedule <menit> [caption] untuk media.',
    'Batalkan: .schedule cancel <id>',
    'Lihat daftar: .schedule list',
    `Menit ${MIN_MINUTES}-${MAX_MINUTES} (minimal 10 menit, maksimal 14 hari; server menolak di bawah 10 menit).`,
].join('\n');

/**
 * @param {object} store - Message store.
 * @returns {object[]} Stored scheduled entries.
 */
function loadEntries(store) {
    try {
        const parsed = JSON.parse(store.getSetting(SETTING_KEY) ?? '[]');
        return Array.isArray(parsed) ? parsed.filter((entry) => entry?.shortId && entry?.chat && entry?.id) : [];
    } catch {
        return [];
    }
}

/**
 * @param {object} store - Message store.
 * @param {object[]} entries - Entries to store.
 */
function saveEntries(store, entries) {
    const now = Date.now();
    store.setSetting(SETTING_KEY, JSON.stringify(entries.filter((entry) => entry.at > now)));
}

export default {
    name: 'schedule',
    aliases: ['jadwal'],
    description: 'Schedule a text or media message, list or cancel scheduled messages',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 3000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} runtime.store - Message store.
     * @param {string} [runtime.text] - Command argument text.
     */
    async run(m, runtime) {
        const text = (runtime?.text ?? '').trim();
        const entries = loadEntries(runtime.store);
        if (!text || text === 'list') {
            const active = entries.filter((entry) => entry.at > Date.now());
            saveEntries(runtime.store, active);
            if (!active.length) {
                await m.reply(text === 'list' ? 'Tidak ada pesan terjadwal aktif.' : USAGE);
                return;
            }
            const lines = active.map((entry) => {
                const when = new Date(entry.at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
                return `${entry.shortId} - ${when} WIB - ${entry.preview}`;
            });
            await m.reply(`Pesan terjadwal aktif:\n${lines.join('\n')}\n\nBatalkan: .schedule cancel <id>`);
            return;
        }
        const [first, ...rest] = text.split(/\s+/);
        if (first === 'cancel' || first === 'batal') {
            const shortId = (rest[0] ?? '').toLowerCase();
            const entry = entries.find((item) => item.shortId === shortId);
            if (!entry) {
                await m.reply('Id itu tidak ditemukan. Lihat daftar dengan .schedule list.');
                return;
            }
            await runtime.suki.unscheduleMessage(entry.chat, { remoteJid: entry.chat, id: entry.id, fromMe: true });
            saveEntries(runtime.store, entries.filter((item) => item.shortId !== shortId));
            await m.reply(`Pesan terjadwal ${shortId} dibatalkan.`);
            return;
        }
        const minutes = Number(first);
        if (!Number.isInteger(minutes) || minutes < MIN_MINUTES || minutes > MAX_MINUTES) {
            await m.reply(`Menit harus bilangan bulat ${MIN_MINUTES}-${MAX_MINUTES} (minimal 10 menit).\n\n${USAGE}`);
            return;
        }
        const body = rest.join(' ').trim();
        const media = m.quoted ? await m.downloadMedia().catch(() => null) : null;
        let content;
        let preview;
        if (media && (media.type === 'image' || media.type === 'video')) {
            content = media.type === 'image'
                ? { image: media.media, caption: body || undefined, mimetype: media.mimetype || undefined }
                : { video: media.media, caption: body || undefined, mimetype: media.mimetype || 'video/mp4' };
            preview = body || `[${media.type}]`;
        } else if (body) {
            content = { text: body };
            preview = body.slice(0, 60);
        } else {
            await m.reply(USAGE);
            return;
        }
        // The 5-second margin plus rounding up keeps the minimum
        // 10-minute request above the server floor after the
        // download and send latency eat into the interval.
        const at = Date.now() + minutes * 60_000 + 5_000;
        const sent = await runtime.suki.sendMessage(m.chat, content, { scheduledTimestamp: Math.ceil(at / 1000) });
        const id = sent?.key?.id;
        if (!id) {
            await m.reply('Pesan terjadwal terkirim tapi id-nya tidak terbaca, jadi tidak bisa dibatalkan dari sini.');
            return;
        }
        const shortId = id.slice(-6).toLowerCase();
        entries.push({ shortId, chat: m.chat, id, at, preview });
        saveEntries(runtime.store, entries);
        const when = new Date(at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        await m.reply(`Terjadwal ${when} WIB. Id: ${shortId}\nBatalkan: .schedule cancel ${shortId}`);
    },
};
