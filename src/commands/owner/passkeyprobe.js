/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { getAbProp } from '../../lib/abprops.js';
import {
    PASSKEY_AB_PROPS,
    classifyPasskeyEnrollment,
    listPasskeyPrologueObservations,
    passkeyMockSelfTest,
    probePasskeyOptions,
} from '../../lib/passkey-probe.js';

export default {
    name: 'passkeyprobe',
    aliases: ['passkey'],
    description: 'Probe read-only iq passkey_request_options (metadata saja); .passkeyprobe status = AB gating + observasi pasif notification passkey_prologue_request + status redaksi raw stanza; .passkeyprobe mock = self-test lokal tanpa iq; .passkeyprobe enroll = penolakan beralasan, enrollment tidak terbukti untuk companion dan tidak ada iq terkirim (owner saja).',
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
     * @param {string[]} [runtime.args] - Words after the command.
     */
    async run(m, runtime) {
        const subcommand = runtime?.args?.[0]?.toLowerCase();
        if (subcommand === 'enroll' || subcommand === 'enrollment') {
            const verdict = classifyPasskeyEnrollment();
            await m.reply([
                'Enrollment passkey dari bot: DITOLAK, tidak ada iq/assertion yang dikirim.',
                ...verdict.reasons.map((reason) => `- ${reason}`),
                'Yang aman: .passkeyprobe (probe read-only), .passkeyprobe status, .passkeyprobe mock.',
            ].join('\n'));
            return;
        }
        if (subcommand && subcommand !== 'mock' && subcommand !== 'status') {
            await m.reply('Subcommand tidak dikenal, tidak ada iq yang dikirim. Pakai: .passkeyprobe | .passkeyprobe status | .passkeyprobe mock | .passkeyprobe enroll');
            return;
        }
        if (subcommand === 'mock') {
            const test = passkeyMockSelfTest();
            await m.reply([
                'MOCK passkey lokal (options sintetis, tidak ada iq/assertion/enrollment):',
                ...Object.entries(test).map(
                    ([name, ok]) => `- ${name}: ${ok ? 'lolos' : 'GAGAL'}`,
                ),
            ].join('\n'));
            return;
        }
        if (subcommand === 'status') {
            const observations = listPasskeyPrologueObservations(runtime?.store, 10);
            const lines = ['AB gating passkey pairing/prologue:'];
            for (const name of PASSKEY_AB_PROPS) {
                const value = runtime?.suki
                    ? await getAbProp(runtime.suki, name).catch(() => null)
                    : null;
                lines.push(`- ${name} = ${value ?? '(tidak ada)'}`);
            }
            lines.push(
                '',
                'Observer passkey prologue (pasif, metadata saja):',
                '- mendengarkan notification type=passkey_prologue_request dari s.whatsapp.net; tidak ada assertion/enrollment/GetRef/DBSC/rotasi ADV yang dibuat.',
                '- redaksi raw stanza aktif: isi passkey_request_options, dbsc_registration, dan anak passkey_prologue (credential_id/webauthn_assertion/prologue_payload/pairing_handoff_proof) hanya disimpan sebagai tag, nama attr, dan panjang (termasuk balasan iq), jadi challenge/assertion tidak pernah persisten.',
                `- observasi tercatat: ${observations.length}`,
            );
            for (const entry of observations) {
                const when = new Date(entry.at).toLocaleString('id-ID', {
                    timeZone: 'Asia/Jakarta',
                    day: '2-digit',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                    hour12: false,
                });
                lines.push(`- ${when} WIB options: ${entry.hasOptions ? `${entry.optionsBytes} byte` : 'tidak ada'}${entry.allowCredentialsCount === undefined ? '' : `, allowCredentials: ${entry.allowCredentialsCount}`}${entry.jsonKeys ? `, kunci JSON: ${entry.jsonKeys.join(', ') || '-'}` : ''}, dbsc: ${entry.dbscBytes} byte`);
            }
            if (observations.length === 0) {
                lines.push('Belum ada notification prologue yang masuk sejak observer dipasang.');
            }
            await m.reply(lines.join('\n'));
            return;
        }
        try {
            const result = await probePasskeyOptions(runtime.suki);
            if (!result.ok) {
                await m.reply(`Probe passkey terkirim, server menolak/gagal${result.errorCode ? ` (kode ${result.errorCode})` : ''}${result.errorText ? `: ${result.errorText}` : ''}. Companion mungkin tidak diizinkan meminta passkey options.`);
                return;
            }
            const lines = [
                'Probe passkey_request_options (read-only, metadata saja):',
                `- balasan: ${result.optionsBytes} byte${result.withinWaWebRange ? '' : ' (di luar rentang 1..4096 WA Web)'}, fingerprint ${result.fingerprint}`,
            ];
            if (result.jsonKeys) {
                lines.push(`- kunci JSON: ${result.jsonKeys.join(', ') || '-'}`);
                lines.push(`- challenge: ${result.hasChallenge ? 'ada' : 'tidak ada'}, rpId: ${result.hasRpId ? 'ada' : 'tidak ada'}${result.allowCredentialsCount === undefined ? '' : `, allowCredentials: ${result.allowCredentialsCount}`}`);
                lines.push(`- timeout: ${result.timeoutMs ?? '-'} ms, userVerification: ${result.userVerification ?? '-'}, transports: ${result.transports?.join(', ') || '-'}, extensions: ${result.extensionKeys?.join(', ') || '-'}`);
            } else {
                lines.push('- payload bukan JSON object yang terbaca; hanya ukuran dan fingerprint dilaporkan.');
            }
            lines.push('Tidak ada assertion dibuat dan tidak ada materi kredensial ditampilkan atau disimpan.');
            await m.reply(lines.join('\n'));
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Probe passkey gagal${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}. Stanza terkirim dalam bentuk persis WA Web; penolakan server adalah hasil probe-nya.`);
        }
    },
};
