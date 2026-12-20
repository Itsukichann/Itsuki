/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { ACS_PROJECTS, acsSocketReady, probeAcsCredential } from '../../lib/acs-probe.js';
import {
    classifyAcsIssuance,
    formatPreflightVerdict,
} from '../../lib/credential-issuance-preflight.js';

export default {
    name: 'acsprobe',
    aliases: ['acs'],
    description: 'Probe ACS blinded credential: .acsprobe preflight [proyek] tanpa mengirim apa pun; tanpa preflight, satu iq sign_credential per panggilan, metadata saja, tanpa retry/redeem (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 60000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {string[]} [runtime.args] - Words after the command.
     * @param {string} [runtime.prefix] - Command prefix for the usage text.
     */
    async run(m, runtime) {
        const prefix = runtime?.prefix ?? '.';
        const args = runtime?.args ?? [];
        const preflightOnly = String(args[0] ?? '').toLowerCase() === 'preflight';
        const project = (preflightOnly ? args[1] : args[0]) ?? 'WA_StatusMusic';
        if (preflightOnly) {
            const verdict = classifyAcsIssuance({
                project,
                knownProjects: ACS_PROJECTS,
                socketReady: acsSocketReady(runtime.suki),
                explicitMintRequest: false,
            });
            await m.reply([
                `Preflight ACS (${project}), tidak ada iq dikirim:`,
                ...formatPreflightVerdict(verdict),
                `Proyek yang dikenal: ${ACS_PROJECTS.join(', ')}.`,
            ].join('\n'));
            return;
        }
        if (!ACS_PROJECTS.includes(project)) {
            await m.reply(`Proyek ACS yang dikenal: ${ACS_PROJECTS.join(', ')}. Pakai ${prefix}acsprobe [proyek], default WA_StatusMusic.`);
            return;
        }
        try {
            const result = await probeAcsCredential(runtime.suki, project);
            if (!result.ok) {
                const detail = result.errorText
                    ?? result.reasons?.join('; ')
                    ?? 'bentuk balasan tidak lengkap';
                await m.reply(`Probe ACS (${project}) terkirim satu iq sign_credential, hasil tidak lolos${result.errorCode ? ` (kode ${result.errorCode})` : ''}: ${detail}. Tidak ada retry.`);
                return;
            }
            const lines = [
                `Probe ACS blinded credential (${project}), satu iq sign_credential:`,
                `- signed_credential: ${result.signedBytes} byte, acs_public_key: ${result.publicKeyBytes} byte, fingerprint ${result.publicKeyFingerprint}`,
                `- dleq_proof: c ${result.proofCBytes ?? '-'} byte, s ${result.proofSBytes ?? '-'} byte (bentuk lolos; proof DLEQ belum diverifikasi, kredensial belum terverifikasi penuh)`,
                `- project_name echo: ${result.projectEcho ?? '-'}${result.t ? `, t ${result.t}` : ''}`,
                `- unblind lokal: ${result.unblindOk ? `berhasil, fingerprint shared secret ${result.sharedSecretFingerprint}` : 'gagal'}`,
                'Token, faktor blinding, kredensial, dan shared secret tidak ditampilkan, tidak disimpan, dan tidak di-redeem. Satu iq per panggilan, tanpa retry atau farming.',
            ];
            await m.reply(lines.join('\n'));
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Probe ACS gagal${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}. Satu iq terkirim dalam bentuk persis WA Web; tidak ada retry.`);
        }
    },
};
