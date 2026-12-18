/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { isSameUser } from './identity.js';

export const EPHEMERAL_DURATIONS = {
    off: 0,
    '24h': 86400,
    '7d': 604800,
    '90d': 7776000,
};

export function resolveTarget(m, args) {
    const quoted = m.quoted?.sender;
    if (typeof quoted === 'string' && quoted !== '' && quoted !== m.chat) {
        return quoted;
    }
    if (Array.isArray(m.mentions) && m.mentions.length > 0) {
        return m.mentions[0];
    }
    const digits = String(args[0] ?? '').replace(/\D/g, '');
    if (digits !== '') {
        return `${digits}@s.whatsapp.net`;
    }
    return null;
}

export function userPart(jid) {
    return String(jid ?? '').split('@')[0];
}

export function isBotTarget(suki, target, store) {
    const botJids = [suki?.user?.id, suki?.user?.lid].filter((jid) => typeof jid === 'string' && jid !== '');
    if (botJids.some((jid) => isSameUser(target, jid))) {
        return true;
    }
    return mappedCounterparts(target, store).some(
        (counterpart) => botJids.some((jid) => isSameUser(counterpart, jid)),
    );
}

function isParticipantAdmin(participant) {
    return participant?.admin === 'admin'
        || participant?.admin === 'superadmin'
        || participant?.isAdmin === true
        || participant?.isSuperAdmin === true;
}

function mappedCounterparts(target, store) {
    const mapped = [];
    for (const lookup of ['getLIDForPN', 'getPNForLID']) {
        try {
            const value = store?.[lookup]?.(target);
            if (typeof value === 'string' && value !== '') {
                mapped.push(value);
            }
        } catch {
            // Mapping lookup is best-effort; an unknown counterpart
            // only narrows matching, it never blocks the command.
        }
    }
    return mapped;
}

function findParticipant(participants, target, store) {
    const candidates = [target, ...mappedCounterparts(target, store)];
    return (participants ?? []).find((participant) => {
        if (typeof participant?.id !== 'string') {
            return false;
        }
        return candidates.some((candidate) => isSameUser(participant.id, candidate));
    }) ?? null;
}

/**
 * Read the group's participants: the store cache the router filled
 * during the admin gate first, a live fetch second, the stale cache
 * last. Returns null when no layer yields a participant list, so the
 * caller can refuse rather than update blind.
 */
async function readParticipants(m, { suki, store }) {
    try {
        const cached = store?.getGroupMetadata?.(m.chat);
        if (Array.isArray(cached?.participants)) {
            return cached.participants;
        }
    } catch {
        // A broken cache read falls through to the live fetch.
    }
    if (typeof suki?.groupMetadata === 'function') {
        try {
            const live = await suki.groupMetadata(m.chat);
            if (Array.isArray(live?.participants)) {
                try {
                    store?.putGroupMetadata?.(live);
                } catch {
                    // Caching is best-effort; the live list is usable.
                }
                return live.participants;
            }
        } catch {
            // A failed live fetch falls through to the stale cache.
        }
    }
    try {
        const stale = store?.getStaleGroupMetadata?.(m.chat);
        if (Array.isArray(stale?.participants)) {
            return stale.participants;
        }
    } catch {
        // No usable metadata at any layer.
    }
    return null;
}

/**
 * Store the LID-to-phone-number pair a participant update result
 * carries in LID groups (Baileys 7.2.1 returns phoneNumber next
 * to the LID), so later targeting and mentions resolve better.
 * Best-effort: a malformed result or store failure never blocks
 * the command reply.
 */
function learnLidMapping(results, store) {
    try {
        for (const result of results ?? []) {
            const lid = result?.jid;
            const phone = result?.phoneNumber;
            if (typeof lid !== 'string' || !lid.endsWith('@lid')) {
                continue;
            }
            if (typeof phone !== 'string' || phone === '') {
                continue;
            }
            const pn = phone.includes('@') ? phone : `${phone.replace(/\D/g, '')}@s.whatsapp.net`;
            if (!pn.endsWith('@s.whatsapp.net')) {
                continue;
            }
            store?.putLidMapping?.({ pn, lid });
        }
    } catch {
        // Learning the mapping is best-effort.
    }
}

function requestJid(entry) {
    return entry?.jid ?? Object.values(entry ?? {})[0];
}

export async function runParticipantCommand(m, { suki, args, store }, { action, verb, usage }) {
    const target = resolveTarget(m, args);
    if (target === null) {
        await m.reply(usage);
        return;
    }
    if (isBotTarget(suki, target, store)) {
        await m.reply('Targetnya bukan bot.');
        return;
    }
    const participants = await readParticipants(m, { suki, store });
    if (participants === null) {
        await m.reply('Tidak bisa memeriksa anggota grup, coba lagi nanti.');
        return;
    }
    const participant = findParticipant(participants, target, store);
    const mention = { mentions: [target] };
    if (action === 'add' && participant !== null) {
        await m.reply({ text: `@${userPart(target)} sudah ada di grup.`, ...mention });
        return;
    }
    if (action === 'remove' && participant === null) {
        await m.reply({ text: `@${userPart(target)} tidak ada di grup.`, ...mention });
        return;
    }
    if (action === 'promote' && participant !== null && isParticipantAdmin(participant)) {
        await m.reply({ text: `@${userPart(target)} sudah menjadi admin.`, ...mention });
        return;
    }
    if (action === 'promote' && participant === null) {
        await m.reply({ text: `@${userPart(target)} tidak ada di grup.`, ...mention });
        return;
    }
    if (action === 'demote' && participant !== null && !isParticipantAdmin(participant)) {
        await m.reply({ text: `@${userPart(target)} bukan admin.`, ...mention });
        return;
    }
    if (action === 'demote' && participant === null) {
        await m.reply({ text: `@${userPart(target)} tidak ada di grup.`, ...mention });
        return;
    }
    let results;
    try {
        results = await suki.groupParticipantsUpdate(m.chat, [target], action);
    } catch (error) {
        await m.reply({ text: `${verb} @${userPart(target)} gagal (${error.message}).`, ...mention });
        return;
    }
    learnLidMapping(results, store);
    const status = results?.[0]?.status;
    if (status === '200') {
        await m.reply({ text: `${verb} @${userPart(target)} berhasil.`, ...mention });
    } else {
        await m.reply({ text: `${verb} @${userPart(target)} gagal (status ${status ?? 'tidak diketahui'}).`, ...mention });
    }
}

export async function runRequestCommand(m, { suki, args, store }, { action, verb, usage }) {
    const target = resolveTarget(m, args);
    if (target === null) {
        await m.reply(usage);
        return;
    }
    if (isBotTarget(suki, target, store)) {
        await m.reply('Targetnya bukan bot.');
        return;
    }
    let pending;
    try {
        pending = await suki.groupRequestParticipantsList(m.chat);
    } catch {
        await m.reply('Tidak bisa memeriksa permintaan gabung, coba lagi nanti.');
        return;
    }
    const candidates = [target, ...mappedCounterparts(target, store)];
    const requested = (Array.isArray(pending) ? pending : []).some((entry) => {
        const jid = requestJid(entry);
        return typeof jid === 'string' && candidates.some((candidate) => isSameUser(jid, candidate));
    });
    if (!requested) {
        await m.reply({ text: `Tidak ada permintaan gabung dari @${userPart(target)}.`, mentions: [target] });
        return;
    }
    let results;
    try {
        results = await suki.groupRequestParticipantsUpdate(m.chat, [target], action);
    } catch (error) {
        await m.reply({ text: `${verb} @${userPart(target)} gagal (${error.message}).`, mentions: [target] });
        return;
    }
    const status = results?.[0]?.status;
    if (status === '200' || status === 'approved' || status === 'rejected') {
        await m.reply({ text: `${verb} @${userPart(target)} berhasil.`, mentions: [target] });
    } else {
        await m.reply({ text: `${verb} @${userPart(target)} gagal (status ${status ?? 'tidak diketahui'}).`, mentions: [target] });
    }
}
