/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    assessStatusScopeSend,
    probeStatusSessionScope,
    statusScopeMockSelfTest,
    statusScopePatchDesign,
    STATUS_SESSION_AB_PROP,
} from '../../lib/status-session-scope.js';

export default {
    name: 'statusscope',
    aliases: ['statussession'],
    description: 'Probe status session-scope; .statusscope mock/design/send untuk mock stanza, desain patch, dan guard kirim (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 30000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} [runtime.store] - Bot store.
     */
    async run(m, runtime) {
        const subcommand = runtime?.args?.[0]?.toLowerCase();
        if (subcommand === 'mock') {
            const test = statusScopeMockSelfTest();
            await m.reply([
                'MOCK lokal status session-scope (stanza placeholder, tidak ada status terkirim):',
                ...Object.entries(test).map(
                    ([name, ok]) => `- ${name}: ${ok ? 'lolos' : 'GAGAL'}`,
                ),
            ].join('\n'));
            return;
        }
        if (subcommand === 'design') {
            await m.reply([
                'Desain patch status session-scope SEND (fragment ada, belum terpasang di postinstall, kiriman live tetap tanpa meta):',
                ...statusScopePatchDesign().map((step, index) => `${index + 1}. ${step}`),
            ].join('\n'));
            return;
        }
        if (subcommand === 'send') {
            const verdict = assessStatusScopeSend(runtime.suki);
            await m.reply(verdict.sendable
                ? 'Encrypt scoped terdeteksi, tetapi jalur kirim scoped belum diaktifkan di bot sampai satu status live audiens kecil terbukti terdekripsi; status tetap dikirim jalur biasa tanpa meta session_scope.'
                : `Tidak dikirim scoped: ${verdict.reasons.join('; ')}. Meta session_scope saja tanpa enkripsi scoped akan membuat audiens gagal decrypt distribusi sender-key, jadi status bot tetap tanpa meta itu. Fragment patch ada tetapi belum terpasang; lihat .statusscope design dan .statusscope mock.`);
            return;
        }
        try {
            const result = await probeStatusSessionScope(runtime.suki, runtime.store);
            const lines = [
                'Probe status session-scope (read-only):',
                `- AB ${STATUS_SESSION_AB_PROP}: ${result.abError ? `gagal dibaca (${result.abError})` : `${result.abValue ?? '(tidak ada)'} (${result.gating.name})`}`,
                `- gating WA Web: scope pengirim ${result.gating.senderScope ? 'AKTIF (mode 2/3)' : 'tidak aktif'}, scope penerima ${result.gating.receiverScope ? 'aktif' : 'tidak aktif'}`,
                `- Baileys supportsStatusSessions: ${result.supportsStatusSessions ? 'true' : 'false/tidak terdeteksi'}`,
            ];
            if (result.audienceDevices !== undefined) {
                lines.push(`- device audiens status yang sudah ter-key (sender-key-memory): ${result.audienceDevices}`);
            }
            if (result.stanzaCounts) {
                lines.push(`- stanza mentah tersimpan: ${result.stanzaCounts.scanned} dipindai, ${result.stanzaCounts.scoped} membawa meta session_scope="status"`);
            }
            lines.push(
                '',
                'Sisi terima Baileys 7.2.4 sudah scoped (decryptMessage sessionScope status, store _status terpisah), tetapi encryptMessage tidak punya opsi scope dan assertSessions menyuntik bundle ke store default. Meta session_scope saja tanpa enkripsi scoped akan membuat audiens gagal decrypt distribusi sender-key, jadi kiriman status bot tetap tanpa meta itu sampai Baileys mendukung encrypt scoped. Probe ini tidak mengirim status apa pun.',
            );
            await m.reply(lines.join('\n'));
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal probe status session-scope${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
    },
};
