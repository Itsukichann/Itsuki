/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { proto } from '@whiskeysockets/baileys';

import { getAbProp } from '../../lib/abprops.js';
import { listAfterReadObservations } from '../../lib/after-read-observe.js';
import {
    AFTER_READ_AB_PROPS,
    afterReadMockSelfTest,
    evaluateAfterReadGate,
    sendAfterReadText,
} from '../../lib/after-read-send.js';

function formatTime(at) {
    return new Date(at).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    });
}

function formatDuration(seconds) {
    if (seconds === undefined) {
        return 'durasi tidak terbaca';
    }
    if (seconds === 0) {
        return '0 detik (dimatikan)';
    }
    if (seconds % 86400 === 0) {
        return `${seconds / 86400} hari`;
    }
    if (seconds % 3600 === 0) {
        return `${seconds / 3600} jam`;
    }
    if (seconds % 60 === 0) {
        return `${seconds / 60} menit`;
    }
    return `${seconds} detik`;
}

export default {
    name: 'afterread',
    aliases: ['after-read'],
    description: 'Observasi after-read ephemeral; .afterread gate/send <detik> <teks>/mock untuk kirim DM after-read ter-gate AB (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, runtime) {
        const subcommand = runtime?.args?.[0]?.toLowerCase();
        if (subcommand === 'mock') {
            const test = await afterReadMockSelfTest();
            await m.reply([
                'MOCK lokal after-read (AB dan socket stub, tidak ada pesan terkirim):',
                ...Object.entries(test).map(
                    ([name, ok]) => `- ${name}: ${ok ? 'lolos' : 'GAGAL'}`,
                ),
            ].join('\n'));
            return;
        }
        if (subcommand === 'gate' || subcommand === 'send') {
            const duration = subcommand === 'send'
                ? Number(runtime.args[1])
                : undefined;
            const text = subcommand === 'send'
                ? runtime.args.slice(2).join(' ').trim()
                : '';
            if (subcommand === 'send' && (!Number.isInteger(duration) || !text)) {
                await m.reply('Format: .afterread send <detik> <teks> di DM ini. Durasi harus ada di daftar timer AB yang diizinkan.');
                return;
            }
            try {
                if (subcommand === 'gate') {
                    const values = {};
                    for (const [key, name] of Object.entries(AFTER_READ_AB_PROPS)) {
                        values[key] = await getAbProp(runtime.suki, name).catch(() => null);
                    }
                    const gate = evaluateAfterReadGate({
                        sendingEnabled: values.sendingEnabled,
                        receiverAllowValues: values.receiverAllowValues,
                        senderOptions: values.senderOptions,
                        fallbackDuration: values.fallbackDuration,
                    });
                    await m.reply([
                        'Gate AB after-read (fetch-first, read-only):',
                        ...Object.entries(AFTER_READ_AB_PROPS).map(
                            ([key, name]) => `- ${name} = ${values[key] ?? '(tidak ada)'}`,
                        ),
                        `- timer diizinkan: ${gate.allowed.length ? gate.allowed.map(formatDuration).join(', ') : '(tidak ada)'}`,
                        gate.allowed.length > 0
                            && evaluateAfterReadGate({
                                sendingEnabled: values.sendingEnabled,
                                receiverAllowValues: values.receiverAllowValues,
                                senderOptions: values.senderOptions,
                                requestedDuration: gate.allowed[0],
                            }).ok
                            ? '- siap kirim dengan salah satu timer di atas: .afterread send <detik> <teks>'
                            : `- belum bisa kirim: ${gate.reasons.filter((reason) => !reason.startsWith('durasi tidak diminta')).join('; ') || 'gate AB belum lengkap'}`,
                    ].join('\n'));
                    return;
                }
                const result = await sendAfterReadText({
                    suki: runtime.suki,
                    chat: m.chat,
                    text,
                    duration,
                    proto,
                });
                await m.reply(result.sent
                    ? `Terkirim sebagai after-read ${formatDuration(result.duration)} (contextInfo.afterReadDuration). Setting disappearing chat tidak diubah.`
                    : `Tidak dikirim: ${result.reasons.join('; ')}. Cek .afterread gate.`);
            } catch (error) {
                await m.reply(`Gagal after-read: ${error?.message ?? error}`);
            }
            return;
        }
        const observations = listAfterReadObservations(runtime?.store, 20);
        const afterRead = observations.filter((entry) => entry.afterRead);
        if (observations.length === 0) {
            await m.reply([
                'Belum ada after-read/ephemeral yang teramati.',
                '',
                'Bot mencatat pasif field yang sudah terbukti di proto (ContextInfo.afterReadDuration, ProtocolMessage.afterReadDuration, dan setting ephemeral), metadata saja, tanpa menghapus atau meng-expire pesan apa pun.',
                '',
                'Cara memicu dari HP: buka chat DM dengan nomor bot, masuk ke info kontak/chat lalu Pesan sementara (disappearing messages), pilih timer after-read kalau opsinya muncul di akunmu, lalu kirim pesan teks biasa ke bot. Setelah itu jalankan .afterread lagi. Kalau opsi after-read belum muncul di HP, yang tercatat hanya setting ephemeral biasa, dan itu memang batas rollout-nya.',
            ].join('\n'));
            return;
        }
        const lines = [
            `Observasi after-read/ephemeral (${observations.length} terakhir, ${afterRead.length} after-read):`,
        ];
        for (const entry of observations) {
            const kind = entry.afterRead
                ? `after-read ${formatDuration(entry.afterReadDuration)} via ${entry.carriers.join(', ')}`
                : `ephemeral biasa${entry.expiration !== undefined ? ` ${formatDuration(entry.expiration)}` : ''}`;
            const where = entry.isGroup ? 'grup' : 'DM';
            lines.push(`- ${formatTime(entry.at)} WIB ${kind} (${where}) chat: ${entry.chat}`);
        }
        if (afterRead.length === 0) {
            lines.push('', 'Belum ada carrier afterReadDuration; yang masuk baru setting ephemeral biasa. Pemicu after-read: dari HP, atur Pesan sementara DM ke timer after-read kalau opsinya tersedia, lalu kirim pesan ke bot.');
        }
        lines.push('', 'Kirim ter-gate AB: .afterread gate, lalu .afterread send <detik> <teks> di DM. Mock lokal: .afterread mock.');
        await m.reply(lines.join('\n'));
    },
};
