/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    BOT_SIGNATURE_ROOT_VERSION,
    CRL_NAMES,
    extractBotSignatureInput,
    fetchBotCrls,
    verifyBotSignature,
} from '../../lib/bot-signature.js';

/**
 * @param {object} cert - Certificate metadata from the lib.
 * @param {string} label - Line label.
 * @returns {string[]} Owner-facing certificate lines.
 */
function formatCert(cert, label) {
    return [
        `${label}: ${cert.subject}`,
        `  issuer: ${cert.issuer}`,
        `  serial: ${cert.serial}, kunci: ${cert.keyType ?? 'tidak diketahui'}`,
        `  berlaku: ${cert.validFrom} s.d. ${cert.validTo}`,
        `  fingerprint SHA-256: ${cert.fingerprint256}`,
    ];
}

export default {
    name: 'botsig',
    aliases: ['botsignature', 'metasig'],
    description: 'Verifikasi tanda tangan Meta AI pada pesan yang di-reply (forward jawaban Meta AI dulu): proof EdDSA, rantai sertifikat ke root Meta, dan status CRL (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} [runtime.store] - Bot store.
     * @param {string} [runtime.prefix] - Command prefix for the usage text.
     */
    async run(m, runtime) {
        const { suki, store } = runtime;
        const prefix = runtime?.prefix ?? '.';
        let input = extractBotSignatureInput(m.quoted?.message);
        if (!input.proofs.length && m.quoted?.key?.id && store?.getMessage) {
            const stored = store.getMessage(m.quoted.key)
                ?? store.getMessage({ ...m.quoted.key, fromMe: true });
            const fromStore = extractBotSignatureInput(stored?.message ?? stored);
            if (fromStore.proofs.length || fromStore.botJid) {
                input = fromStore;
            }
        }
        if (!input.proofs.length && !input.botJid) {
            input = extractBotSignatureInput(m.message?.message);
        }
        if (!input.proofs.length && !input.botJid) {
            await m.reply(`Forward jawaban Meta AI ke sini, lalu balas pesan itu dengan ${prefix}botsig. Pesan yang di-reply tidak membawa forwardedAiBotMessageInfo maupun proof tanda tangan.`);
            return;
        }
        const lines = ['Verifikasi tanda tangan Meta AI:'];
        if (input.botName || input.creatorName) {
            lines.push(`Bot: ${input.botName ?? '-'}${input.creatorName ? ` (oleh ${input.creatorName})` : ''}`);
        }
        lines.push(`botJid: ${input.botJid ?? 'tidak ada'}${input.isForwarded ? ' (forward)' : ''}`);
        const crlByName = await fetchBotCrls(suki);
        const verdict = verifyBotSignature(input, { crlByName });
        for (const proof of verdict.summary ?? []) {
            lines.push(`Proof ${proof.useCaseName}: versi ${proof.version ?? '-'}, chain ${proof.chainLength} sertifikat, signature ${proof.signatureBytes} byte`);
        }
        if (verdict.unifiedBytes) {
            lines.push(`unifiedResponse.data: ${verdict.unifiedBytes} byte, payload ditandatangani: ${verdict.payloadBytes} byte`);
        }
        if (verdict.botFbid) {
            lines.push(`botFbid: ${verdict.botFbid} (${verdict.botFbidSource})`);
        }
        for (const cert of verdict.certificates ?? []) {
            lines.push(...formatCert(cert, `Sertifikat posisi ${cert.position}${cert.position === 0 ? ' (leaf)' : ''}`));
        }
        if (verdict.root) {
            lines.push(...formatCert(verdict.root, `Root terpaku (versi ${BOT_SIGNATURE_ROOT_VERSION})`));
        }
        if (verdict.chainOk !== undefined) {
            lines.push(`Rantai sertifikat ke root: ${verdict.chainOk ? 'valid' : 'TIDAK valid'}`);
            lines.push(`Signature EdDSA atas payload: ${verdict.signatureOk ? 'cocok' : 'TIDAK cocok'}`);
        }
        for (const crlName of CRL_NAMES) {
            const crl = crlByName[crlName];
            const check = (verdict.revocationChecks ?? [])
                .find((entry) => entry.crlName === crlName);
            if (crl?.serials) {
                const until = crl.nextUpdateMs
                    ? `, berlaku s.d. ${new Date(crl.nextUpdateMs).toISOString()}`
                    : '';
                lines.push(`CRL ${crlName}: ${crl.serials.size} serial dicabut${until}; sertifikat terkait: ${check?.status ?? 'tidak dicek'}`);
            } else {
                lines.push(`CRL ${crlName}: tidak terbaca (${crl?.error ?? 'tidak ada'}); status pencabutan sertifikat terkait tidak diketahui`);
            }
        }
        for (const problem of verdict.problems ?? []) {
            lines.push(`Masalah: ${problem}`);
        }
        lines.push(verdict.result === 'valid'
            ? 'Hasil: VALID, jawaban ini benar ditandatangani Meta AI dan tidak ada sertifikat yang dicabut.'
            : verdict.result === 'indeterminate' && verdict.cryptoOk
                ? 'Hasil: BELUM TERBUKTI PENUH (indeterminate): signature dan rantai sertifikat valid, tetapi status pencabutan tidak diketahui karena CRL tidak terbaca/kedaluwarsa.'
                : 'Hasil: TIDAK valid / belum terbukti, lihat masalah di atas.');
        await m.reply(lines.join('\n'));
    },
};
