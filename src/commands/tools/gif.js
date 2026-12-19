/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { isAdultContent, isBlockedQuery } from '../../lib/content-guard.js';
import { fetchBytes, setProcessing } from '../../lib/media-helpers.js';
import { loadScraper } from '../../scrapers/index.js';

const GIF_ATTRIBUTION_KLIPY = 3;
const RANDOM_POOL = 8;
const LIST_LIMIT = 10;
const USAGE = 'Panel GIF Klipy. .gif <kata kunci> untuk kirim GIF, .gif untuk yang lagi trending, '
    + '.gif list <kata kunci> untuk daftar hasil, .gif <kata kunci> #<nomor> untuk pilih nomor tertentu.';

function isGuarded(text) {
    return isBlockedQuery(text) && isAdultContent(text);
}

async function runChecked(m, runtime) {
    let text = String(runtime?.text ?? '').trim();
    let listOnly = false;
    if (/^(list|search)\s+/i.test(text)) {
        listOnly = true;
        text = text.replace(/^(list|search)\s+/i, '').trim();
    }
    let pick = null;
    const pickMatch = text.match(/\s+#(\d{1,2})$/);
    if (pickMatch) {
        pick = Number(pickMatch[1]);
        text = text.slice(0, pickMatch.index).trim();
    }
    if (listOnly && !text) {
        await m.reply(USAGE);
        return;
    }
    if (text && isGuarded(text)) {
        await m.reply('Kata kunci itu diblokir.');
        return;
    }
    const klipy = await loadScraper('klipy');
    const results = (text
        ? await klipy.searchGifs(text, { limit: 20 })
        : await klipy.trendingGifs({ limit: 20 }))
        .filter(gif => !isGuarded(gif.title ?? ''));
    if (results.length === 0) {
        await m.reply(text
            ? `Tidak ada GIF untuk "${text}".`
            : 'GIF trending lagi kosong, coba lagi nanti ya.');
        return;
    }
    if (listOnly) {
        const lines = results.slice(0, LIST_LIMIT)
            .map((gif, index) => `${index + 1}. ${gif.title ?? 'GIF tanpa judul'}`);
        await m.reply(`Hasil GIF untuk "${text}":\n${lines.join('\n')}\n\nKirim .gif ${text} #<nomor> untuk memilih.`);
        return;
    }
    const gif = pick !== null
        ? results[pick - 1]
        : results[Math.floor(Math.random() * Math.min(RANDOM_POOL, results.length))];
    if (!gif) {
        await m.reply(`Nomor GIF di luar hasil 1-${results.length}.`);
        return;
    }
    const bytes = await fetchBytes(gif.url, { maxBytes: 16 * 1024 * 1024 });
    if (!bytes || bytes.length === 0 || bytes.subarray(4, 8).toString() !== 'ftyp') {
        await m.reply('GIF-nya gagal diunduh. Coba kata kunci lain ya.');
        return;
    }
    await m.reply({
        video: bytes,
        mimetype: 'video/mp4',
        gifPlayback: true,
        gifAttribution: GIF_ATTRIBUTION_KLIPY,
        ...(gif.title ? { accessibilityLabel: gif.title } : {}),
    });
}

/**
 * Search the Klipy GIF panel and send one result as a GIF, or list
 * the results to pick from by number. Without keywords it sends a
 * trending GIF.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} runtime - Command runtime.
 */
export default {
    name: 'gif',
    aliases: ['gifs'],
    description: 'Cari GIF di panel Klipy: .gif <kata kunci>, .gif untuk trending, .gif list <kata kunci> untuk daftar.',
    category: 'tools',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        await setProcessing(m, true);
        try {
            await runChecked(m, runtime);
        } catch {
            await m.reply('Gagal mengambil GIF. Coba lagi nanti ya.');
        } finally {
            await setProcessing(m, false);
        }
    },
};
