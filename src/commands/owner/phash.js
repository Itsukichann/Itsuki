/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { isHostedLidUser, isHostedPnUser, jidDecode } from '@whiskeysockets/baileys';

import { readBroadcastLists } from '../../lib/broadcast-list.js';
import { baileysPhashV2, phashV2, phashV3, validatePhash } from '../../lib/phash.js';

function meDeviceJid(suki) {
    const device = jidDecode(suki.user?.id)?.device ?? 0;
    const lidUser = jidDecode(suki.user?.lid)?.user;
    return lidUser ? `${lidUser}:${device}@lid` : suki.user?.id;
}

async function deviceAudience(suki, users) {
    const devices = typeof suki.getUSyncDevices === 'function'
        ? await suki.getUSyncDevices(users, true, false).catch(() => [])
        : [];
    const audience = devices
        .map((device) => device.jid)
        .filter((jid) => jid
            && !isHostedLidUser(jid)
            && !isHostedPnUser(jid)
            && jidDecode(jid)?.device !== 99);
    const me = meDeviceJid(suki);
    if (me && !audience.includes(me)) {
        audience.push(me);
    }
    return audience;
}

function formatAudience(label, users, devices, received) {
    const lines = [
        `${label}: ${users.length} user, ${devices.length} device (termasuk device bot).`,
        `- user phashV2: ${phashV2(users)}`,
        `- user phashV3: ${phashV3(users)}`,
        `- device phashV2: ${phashV2(devices)}`,
        `- device phashV3: ${phashV3(devices)}`,
        `- device Baileys V2: ${baileysPhashV2(devices)}`,
    ];
    if (received) {
        const userResult = validatePhash(received, users);
        const deviceResult = validatePhash(received, devices);
        lines.push(
            `- validasi ${received}: user ${userResult.valid ? 'cocok' : `tidak cocok (${userResult.reason})`}, `
            + `device ${deviceResult.valid ? 'cocok' : `tidak cocok (${deviceResult.reason})`}`,
        );
    }
    lines.push(
        'WA Web mengirim device phashV2 sebagai attr phash stanza grup/broadcast; '
        + 'ack server dibandingkan dengan nilai itu dan mismatch memicu resend. '
        + 'phashV3 dipakai validasi hash peer-broadcast masuk. '
        + 'Bentuk Baileys V2 beda format dan potongan, jadi tidak akan cocok dengan ack server.',
    );
    return lines.join('\n');
}

export default {
    name: 'phash',
    aliases: [],
    description: 'Hitung phashV2/phashV3 audience grup atau broadcast dan validasi phash masuk: .phash [groupJid] [phash], .phash broadcast <nama> [phash] (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const { suki } = runtime;
        const prefix = runtime?.prefix ?? '.';
        const args = runtime?.args ?? [];
        try {
            if (args[0] === 'broadcast') {
                const list = readBroadcastLists(runtime.store)[args[1]];
                if (!list) {
                    await m.reply(`Daftar broadcast "${args[1] ?? ''}" tidak ada. Pakai ${prefix}broadcast list dulu.`);
                    return;
                }
                const devices = await deviceAudience(suki, list.recipients);
                await m.reply(formatAudience(
                    `Broadcast "${args[1]}" (${list.jid})`,
                    list.recipients,
                    devices,
                    args[2],
                ));
                return;
            }
            const groupJid = args[0]?.endsWith('@g.us') ? args[0] : m.chat;
            const received = args[0]?.endsWith('@g.us') ? args[1] : args[0];
            if (!groupJid?.endsWith('@g.us')) {
                await m.reply(`Pakai di grup, atau ${prefix}phash <groupJid> [phash], atau ${prefix}phash broadcast <nama> [phash].`);
                return;
            }
            const metadata = await suki.groupMetadata(groupJid);
            const users = (metadata?.participants ?? []).map((participant) => participant.id);
            if (!users.length) {
                await m.reply('Metadata grup tidak punya participant.');
                return;
            }
            const devices = await deviceAudience(suki, users);
            await m.reply(formatAudience(
                `Grup ${metadata.subject ?? groupJid} (${groupJid})`,
                users,
                devices,
                received,
            ));
        } catch (error) {
            await m.reply(`Gagal menghitung phash: ${error?.message ?? error}`);
        }
    },
};
