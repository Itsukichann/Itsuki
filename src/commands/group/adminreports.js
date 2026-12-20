/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { extractMessageContent, getContentType } from '@whiskeysockets/baileys';
import { fetchAdminReports, isAdminReportsRefusedError } from '../../lib/admin-reports.js';
import { userPart } from '../../lib/group-admin.js';
import { isSameUser } from '../../lib/identity.js';

const MAX_REPORTS = 20;
const MAX_REPORTERS_SHOWN = 8;
const MAX_CONTENT_CHARS = 120;

const CONTENT_LABELS = {
    conversation: 'teks',
    extendedTextMessage: 'teks',
    imageMessage: 'gambar',
    videoMessage: 'video',
    audioMessage: 'audio',
    documentMessage: 'dokumen',
    stickerMessage: 'stiker',
    locationMessage: 'lokasi',
    liveLocationMessage: 'lokasi langsung',
    contactMessage: 'kontak',
    contactsArrayMessage: 'kontak',
    pollCreationMessage: 'poll',
    pollCreationMessageV2: 'poll',
    pollCreationMessageV3: 'poll',
    reactionMessage: 'reaksi',
    albumMessage: 'album',
};

function formatWib(timestampSeconds) {
    if (!timestampSeconds) {
        return '-';
    }
    const formatted = new Date(timestampSeconds * 1000).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
    return `${formatted} WIB`;
}

function cleanName(value) {
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function candidateJids(jid, store, phoneNumber) {
    const candidates = [];
    const add = (value) => {
        if (typeof value === 'string' && value.includes('@') && !candidates.includes(value)) {
            candidates.push(value);
        }
    };
    add(jid);
    if (phoneNumber) {
        const digits = String(phoneNumber).replace(/\D/g, '');
        if (digits) {
            add(`${digits}@s.whatsapp.net`);
        }
    }
    for (const candidate of [...candidates]) {
        try {
            add(store?.getPNForLID?.(candidate));
        } catch {
            // Name lookup is best-effort.
        }
        try {
            add(store?.getLIDForPN?.(candidate));
        } catch {
            // Name lookup is best-effort.
        }
    }
    return candidates;
}

function participantFor(candidates, participants) {
    return (participants ?? []).find((participant) => {
        const ids = [participant?.id, participant?.lid, participant?.phoneNumber]
            .filter((value) => typeof value === 'string' && value.includes('@'));
        return ids.some((id) => candidates.some((candidate) => isSameUser(id, candidate)));
    });
}

function displayName(jid, store, participants, fallback = {}) {
    const candidates = candidateJids(jid, store, fallback.phoneNumber);
    for (const candidate of candidates) {
        let contact;
        try {
            contact = store?.getContact?.(candidate);
        } catch {
            contact = undefined;
        }
        const name = cleanName(contact?.name)
            || cleanName(contact?.notify)
            || cleanName(contact?.verifiedName);
        if (name) {
            return name;
        }
        if (contact?.username) {
            return `@${String(contact.username).replace(/^@/, '')}`;
        }
    }
    const participant = participantFor(candidates, participants);
    if (participant?.username) {
        return `@${String(participant.username).replace(/^@/, '')}`;
    }
    if (fallback.username) {
        return `@${String(fallback.username).replace(/^@/, '')}`;
    }
    const phone = fallback.phoneNumber
        ? userPart(fallback.phoneNumber)
        : userPart(participant?.phoneNumber);
    if (phone) {
        return phone;
    }
    const pn = candidates.find((candidate) => candidate.endsWith('@s.whatsapp.net'));
    return pn ? userPart(pn) : 'Tidak diketahui';
}

function describeContent(content) {
    const extracted = extractMessageContent(content);
    const type = getContentType(extracted);
    if (!type) {
        return undefined;
    }
    const body = extracted[type];
    let label = CONTENT_LABELS[type] ?? type.replace(/Message$/, '');
    if (type === 'audioMessage' && body?.ptt) {
        label = 'voice note';
    }
    const rawText = typeof body === 'string'
        ? body
        : body?.text ?? body?.caption ?? body?.name ?? body?.fileName ?? body?.displayName ?? body?.address;
    const text = typeof rawText === 'string' ? rawText.replace(/\s+/g, ' ').trim() : '';
    const truncated = text.length > MAX_CONTENT_CHARS ? `${text.slice(0, MAX_CONTENT_CHARS)}…` : text;
    return truncated ? `[${label}] ${truncated}` : `[${label}]`;
}

function storedMessages(store, chat) {
    try {
        return store?.listMessages?.(chat, 200) ?? [];
    } catch {
        return [];
    }
}

function cachedParticipants(store, chat) {
    try {
        const fresh = store?.getGroupMetadata?.(chat);
        if (Array.isArray(fresh?.participants)) {
            return fresh.participants;
        }
    } catch {
        // Fall through to the stale cache.
    }
    try {
        const stale = store?.getStaleGroupMetadata?.(chat);
        return Array.isArray(stale?.participants) ? stale.participants : [];
    } catch {
        return [];
    }
}

function reportBlock(report, index, stored, store, chat, participants) {
    const reporters = [...report.reporters].sort((a, b) => b.timestamp - a.timestamp);
    const shownReporters = reporters.slice(0, MAX_REPORTERS_SHOWN);
    const reporterNames = shownReporters.length > 0
        ? shownReporters
            .map((reporter) => displayName(reporter.jid, store, participants, reporter))
            .join(', ')
        : 'Tidak diketahui';
    const extraReporters = reporters.length - shownReporters.length;
    const reporterSuffix = extraReporters > 0 ? `, +${extraReporters} lainnya` : '';
    const latestReport = reporters[0]?.timestamp;

    let sender = 'Tidak diketahui';
    let content = 'tidak ada di store bot (pesan lama/sebelum bot masuk)';
    let messageTime = '-';
    if (stored) {
        sender = stored.key?.fromMe
            ? 'Itsuki'
            : displayName(stored.key?.participant ?? stored.participant, store, participants);
        content = describeContent(stored.message) ?? 'tidak terbaca di store bot';
        messageTime = formatWib(stored.messageTimestamp);
    } else {
        let fallback;
        try {
            fallback = store?.getMessage?.({ remoteJid: chat, id: report.messageId, fromMe: false });
        } catch {
            fallback = undefined;
        }
        const described = fallback ? describeContent(fallback) : undefined;
        if (described) {
            content = described;
        }
    }

    return [
        `${index + 1}. Nama report: ${reporterNames}${reporterSuffix}`,
        `   Pengirim: ${sender}`,
        `   Isi: ${content}`,
        `   Waktu pesan: ${messageTime}`,
        `   Waktu report: ${formatWib(latestReport)}`,
    ].join('\n');
}

/**
 * Toggle member reports to group admins and list them. The app
 * has no toggle for this in group permissions; the w:g2 iq
 * accepts allow_admin_reports and not_allow_admin_reports tags,
 * the same tags the server sends back in group notifications.
 * The list response carries only message ids and reporters, so
 * each report is joined against the bot store for the original
 * sender, time, and content when still retained.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {object} [opts.suki] - Baileys socket.
 * @param {string[]} [opts.args] - Command arguments.
 * @param {string} [opts.prefix] - Command prefix for the usage line.
 * @param {import('../../store/index.js').StoreHandle} [opts.store] - Store holding retained messages for the list join.
 */
export async function runAdminReports(m, { suki, args = [], prefix = '.', store }) {
    const mode = args[0]?.toLowerCase();
    if (mode === 'list') {
        const reports = await fetchAdminReports(suki, m.chat).catch((error) => {
            if (isAdminReportsRefusedError(error)) {
                return null;
            }
            throw error;
        });
        if (reports === null) {
            await m.reply(`Laporan ke admin belum aktif di grup ini. Aktifkan dengan ${prefix}adminreports on.`);
            return;
        }
        if (reports.length === 0) {
            await m.reply('Tidak ada laporan ke admin.');
            return;
        }
        const byId = new Map();
        for (const stored of storedMessages(store, m.chat)) {
            if (stored?.key?.id && !byId.has(stored.key.id)) {
                byId.set(stored.key.id, stored);
            }
        }
        const participants = cachedParticipants(store, m.chat);
        const blocks = reports.slice(0, MAX_REPORTS).map((report, index) => (
            reportBlock(report, index, byId.get(report.messageId), store, m.chat, participants)
        ));
        const shownNote = reports.length > MAX_REPORTS ? ` (menampilkan ${MAX_REPORTS} pertama)` : '';
        await m.reply(`Laporan ke admin (${reports.length})${shownNote}:\n\n${blocks.join('\n\n')}`);
        return;
    }
    if (mode !== 'on' && mode !== 'off') {
        await m.reply(`Cara pakai: ${prefix}adminreports on/off/list`);
        return;
    }
    await suki.query({
        tag: 'iq',
        attrs: {
            id: suki.generateMessageTag(),
            type: 'set',
            to: m.chat,
            xmlns: 'w:g2',
        },
        content: [{
            tag: mode === 'on' ? 'allow_admin_reports' : 'not_allow_admin_reports',
            attrs: {},
        }],
    });
    await m.reply(mode === 'on' ? 'Laporan ke admin aktif.' : 'Laporan ke admin nonaktif.');
}

export default {
    name: 'adminreports',
    description: 'Aktifkan, matikan, atau daftar laporan anggota ke admin grup beserta isi pesan aslinya.',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,
    run: runAdminReports,
};
