/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { fetchMexPhoneTcStatus } from '../../lib/mex-phone-tc.js';

export default {
    name: 'mexpn',
    aliases: ['mexphone'],
    description: 'Fetch phone-number via MEX untuk satu LID: laporan hanya SHARED/HIDDEN tanpa menampilkan nomor (owner saja). Pakai: .mexpn <lid> [groupJid]',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, runtime) {
        const prefix = runtime?.prefix ?? '.';
        const rawTarget = String(runtime?.args?.[0] ?? '').trim();
        const lid = /^\d+$/.test(rawTarget) ? `${rawTarget}@lid` : rawTarget;
        if (!/^\d+@lid$/.test(lid)) {
            await m.reply(`Pakai: ${prefix}mexpn <lid> [groupJid]. Target harus LID (angka saja atau digits@lid); nomor telepon tidak pernah ditampilkan, hanya status SHARED/HIDDEN.`);
            return;
        }
        const commonGroupId = String(runtime?.args?.[1] ?? '').trim() || undefined;
        if (commonGroupId && !commonGroupId.endsWith('@g.us')) {
            await m.reply('Argumen kedua harus group JID (...@g.us) sebagai hint grup bersama, atau kosongkan.');
            return;
        }
        try {
            const result = await fetchMexPhoneTcStatus(runtime.suki, { lid, commonGroupId });
            await m.reply([
                'Phone-number MEX (xwa2_phone_number_fetch):',
                `- status: ${result.status}`,
                `- TC token terkirim: ${result.tcTokenSent ? `ya (${result.tcTokenLength} byte)` : 'tidak ada token tersimpan'}`,
                `- hint grup bersama: ${result.commonGroupSent ? 'ya' : 'tidak'}`,
                ...(result.replyBytes !== undefined
                    ? [`- balasan: ${result.replyBytes} byte, awal ${result.replyHeadHex}`]
                    : []),
                ...(result.error ? [`- catatan: ${result.error}`] : []),
            ].join('\n'));
        } catch (error) {
            await m.reply(`Fetch MEX phone-number gagal: ${error?.message ?? error}`);
        }
    },
};
