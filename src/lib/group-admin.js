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

export function isBotTarget(suki, target) {
    return suki?.user?.id !== undefined && isSameUser(target, suki.user.id);
}

export async function runParticipantCommand(m, { suki, args }, { action, verb, usage }) {
    const target = resolveTarget(m, args);
    if (target === null) {
        await m.reply(usage);
        return;
    }
    if (isBotTarget(suki, target)) {
        await m.reply('Targetnya bukan bot.');
        return;
    }
    const results = await suki.groupParticipantsUpdate(m.chat, [target], action);
    const status = results?.[0]?.status;
    if (status === '200') {
        await m.reply({ text: `${verb} @${userPart(target)} berhasil.`, mentions: [target] });
    } else {
        await m.reply({ text: `${verb} @${userPart(target)} gagal (status ${status ?? 'tidak diketahui'}).`, mentions: [target] });
    }
}

export async function runRequestCommand(m, { suki, args }, { action, verb, usage }) {
    const target = resolveTarget(m, args);
    if (target === null) {
        await m.reply(usage);
        return;
    }
    const results = await suki.groupRequestParticipantsUpdate(m.chat, [target], action);
    const status = results?.[0]?.status;
    if (status === '200' || status === 'approved' || status === 'rejected') {
        await m.reply({ text: `${verb} @${userPart(target)} berhasil.`, mentions: [target] });
    } else {
        await m.reply({ text: `${verb} @${userPart(target)} gagal (status ${status ?? 'tidak diketahui'}).`, mentions: [target] });
    }
}
