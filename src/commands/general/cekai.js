import { BotError } from '../../lib/errors.js';
import { loadScraper } from '../../scrapers/index.js';

const MIN_TEXT_CHARACTERS = 300;

const ASSESSMENT_LABELS = {
    AI_SIGNALS_FOUND: 'Ditemukan sinyal AI',
    NO_AI_SIGNALS_FOUND: 'Tidak ditemukan sinyal AI',
    UNVERIFIED_AI_SIGNALS_ONLY: 'Sinyal AI ditemukan, tapi belum terverifikasi',
};

const KIND_LABELS = {
    IMAGE: 'Gambar',
    TEXT: 'Teks',
};

const SIGNAL_LABELS = {
    FOUND: 'ditemukan',
    NOT_FOUND: 'tidak ditemukan',
};

const dateFormatter = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
});

/**
 * Set or clear the processing reaction on the command message.
 * The reaction is cosmetic only; a failed react must never break
 * the check.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {boolean} on - True to show the clock, false to remove it.
 */
async function setProcessing(m, on) {
    try {
        await m.react(on ? '🕒' : '');
    } catch {
        // Reaction is cosmetic; ignore failures.
    }
}

function formatTimestamp(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return value;
    }
    return `${dateFormatter.format(date)} WIB`;
}

function signalLine(label, signal, statusKey) {
    if (!signal || typeof signal !== 'object') {
        return null;
    }
    const status = signal[statusKey];
    if (status === undefined) {
        return null;
    }
    const labelText = SIGNAL_LABELS[status] ?? String(status).toLowerCase();
    return `${label}: ${labelText}`;
}

function watermarkLine(watermark) {
    const base = signalLine('Watermark tak terlihat', watermark, 'status');
    if (base === null) {
        return null;
    }
    if (watermark.status !== 'FOUND') {
        return base;
    }
    const details = [];
    if (typeof watermark.system_name === 'string' && watermark.system_name) {
        details.push(watermark.system_name);
    }
    if (watermark.timestamp) {
        details.push(formatTimestamp(watermark.timestamp));
    }
    return details.length > 0 ? `${base} (${details.join(', ')})` : base;
}

function iptcLine(iptc) {
    const base = signalLine('IPTC', iptc, 'metadata_status');
    if (base === null) {
        return null;
    }
    if (iptc.metadata_status !== 'FOUND') {
        return base;
    }
    return typeof iptc.classification === 'string' && iptc.classification
        ? `${base} (${iptc.classification})`
        : base;
}

function formatResult(result) {
    const lines = [];
    if (typeof result.status === 'string' && result.status !== 'SUCCESS') {
        lines.push(`Status: ${result.status}`);
    }
    lines.push(`Hasil: ${ASSESSMENT_LABELS[result.assessment] ?? result.assessment ?? 'tidak diketahui'}`);
    if (result.media_kind !== undefined) {
        lines.push(`Jenis: ${KIND_LABELS[result.media_kind] ?? result.media_kind}`);
    }
    for (const line of [
        watermarkLine(result.invisible_watermark),
        signalLine('C2PA', result.c2pa, 'status'),
        iptcLine(result.iptc),
        signalLine('Watermark teks', result.text_watermark, 'status'),
    ]) {
        if (line !== null) {
            lines.push(line);
        }
    }
    if (typeof result.preview_image_url === 'string' && result.preview_image_url) {
        lines.push(`Pratinjau: ${result.preview_image_url}`);
    }
    return lines.join('\n');
}

/**
 * Check the command's own or quoted image, or a text of at least
 * 300 characters, for AI-generation signals through the Meta AI
 * identification scraper, and reply with the assessment plus the
 * C2PA, watermark, and IPTC signal details. Images win over text;
 * video and audio are refused.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 */
export default {
    name: 'cekai',
    aliases: [],
    description: 'Periksa sinyal AI pada gambar atau teks.',
    category: 'general',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 20000,
    async run(m, runtime) {
        await setProcessing(m, true);
        try {
            await runChecked(m, runtime);
        } finally {
            await setProcessing(m, false);
        }
    },
};

async function runChecked(m, runtime) {
    const { text: commandText = '' } = runtime ?? {};
    let downloaded = null;
    try {
        downloaded = await m.downloadMedia('buffer');
    } catch (error) {
        if (error instanceof BotError && error.code === 'no-media') {
            downloaded = null;
        } else {
            throw error;
        }
    }
    const { identify } = await loadScraper('metaai');
    if (downloaded !== null) {
        const { type, media, mimetype } = downloaded;
        if (!Buffer.isBuffer(media)) {
            throw new BotError('cekai-media-type', 'cekai requires buffered media');
        }
        const mime = mimetype || '';
        if (type === 'video' || type === 'audio' || (mime !== '' && !mime.startsWith('image/'))) {
            await m.reply('Cekai hanya untuk gambar atau teks. Kirim .cekai bersama gambar, reply gambar dengan .cekai, atau kirim .cekai dengan teks minimal 300 karakter.');
            return;
        }
        let result;
        try {
            result = await identify(media);
        } catch (error) {
            await m.reply(`Gagal memeriksa: ${error.message}`);
            return;
        }
        await m.reply(formatResult(result));
        return;
    }
    const rawText = commandText.trim() || (m.quoted?.text ?? '').trim();
    const characters = Array.from(rawText).length;
    if (characters === 0) {
        await m.reply('Kirim .cekai bersama gambar, reply gambar dengan .cekai, atau kirim .cekai dengan teks minimal 300 karakter.');
        return;
    }
    if (characters < MIN_TEXT_CHARACTERS) {
        await m.reply(`Teks minimal ${MIN_TEXT_CHARACTERS} karakter. Saat ini: ${characters} karakter.`);
        return;
    }
    const { identifyText } = await loadScraper('metaai');
    let result;
    try {
        result = await identifyText(rawText);
    } catch (error) {
        await m.reply(`Gagal memeriksa: ${error.message}`);
        return;
    }
    await m.reply(formatResult(result));
}
