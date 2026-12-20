/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { AIRich } from '../../lib/rich.js';
import { loadOrCreateRichSigningKey } from '../../lib/rich-signing-key.js';

const LAST_SIGNATURE_SETTING = 'rich:last-signature';

function signatureSettingKey(chat, id) {
    return `rich:sig:${chat}:${id}`;
}

function extractUnifiedData(message) {
    const content = message?.message ?? message;
    return content?.botForwardedMessage?.message?.richResponseMessage?.unifiedResponse?.data
        ?? content?.botForwardedMessage?.richResponseMessage?.unifiedResponse?.data
        ?? content?.richResponseMessage?.unifiedResponse?.data
        ?? null;
}

function usage(prefix) {
    return [
        'AIRich + tanda tangan Ed25519 milik Itsuki (bukan proof Meta AI):',
        `- ${prefix}rich <teks> — kirim pesan rich bertanda tangan ke chat ini`,
        `- ${prefix}rich js <kode> — kirim blok kode JavaScript + kartu document code.js (alias: document, doc, file)`,
        `- ${prefix}rich pubkey — tampilkan public key + fingerprint (aman dibagikan)`,
        `- ${prefix}rich sig — metadata signature terakhir (publik)`,
        `- ${prefix}rich verify — balas pesan rich bot dengan ini untuk verifikasi`,
        'Private key dibuat sekali di session/itsuki-signing-private.pem (0600), tidak pernah ditampilkan atau dikirim. Proof Ed25519 Itsuki tertanam di verificationMetadata (useCase 0 generik, certificateChain kosong) — bukan proof Meta WA_BOT_MSG.',
    ].join('\n');
}

export default {
    name: 'rich',
    aliases: ['airich'],
    description: 'Kirim pesan AIRich bertanda tangan Ed25519 milik Itsuki; sub: js | pubkey | sig | verify (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} [runtime.store] - Bot store.
     * @param {string} [runtime.text] - Command text after the name.
     * @param {string[]} [runtime.args] - Command arguments.
     * @param {string} [runtime.prefix] - Command prefix.
     */
    async run(m, runtime) {
        const { suki, store } = runtime;
        const prefix = runtime?.prefix ?? '.';
        const sub = (runtime?.args?.[0] ?? '').toLowerCase();
        const keys = await loadOrCreateRichSigningKey();
        if (sub === 'pubkey') {
            await m.reply([
                `Public key AIRich Itsuki (keyId ${keys.keyId}, fingerprint ${keys.fingerprint}):`,
                keys.publicKeyPem.trim(),
                'Bagikan ini ke siapa pun yang perlu memverifikasi signature Itsuki. Private key tidak pernah ditampilkan.',
            ].join('\n'));
            return;
        }
        if (sub === 'sig') {
            const raw = store?.getSetting?.(LAST_SIGNATURE_SETTING);
            await m.reply(raw
                ? `Signature sidecar terakhir:\n${raw}`
                : `Belum ada signature. Kirim dulu dengan ${prefix}rich <teks>.`);
            return;
        }
        if (sub === 'verify') {
            const quotedId = m.quoted?.key?.id;
            let quotedMessage = m.quoted?.message;
            if (quotedId && store?.getMessage) {
                const stored = store.getMessage(m.quoted.key)
                    ?? store.getMessage({ ...m.quoted.key, fromMe: true });
                if (stored) {
                    quotedMessage = stored?.message ?? stored;
                }
            }
            const extracted = AIRich.extractSignatureMetadata(quotedMessage, keys.keyId);
            if (extracted) {
                const valid = AIRich.verifyMessageSignature({
                    message: quotedMessage,
                    publicKey: keys.publicKeyPem,
                    keyId: keys.keyId,
                });
                await m.reply(valid
                    ? `Proof tertanam Itsuki VALID (keyId ${keys.keyId}, payloadSha256 ${extracted.signatureMetadata.payloadSha256.slice(0, 16)}…). Pesan ini benar ditandatangani kunci Itsuki, bukan Meta AI.`
                    : 'Proof tertanam Itsuki TIDAK valid untuk pesan ini (data berubah atau proof tidak cocok).');
                return;
            }
            const unifiedData = extractUnifiedData(quotedMessage);
            const raw = quotedId ? store?.getSetting?.(signatureSettingKey(m.chat, quotedId)) : null;
            if (!unifiedData || !raw) {
                await m.reply(`Balas pesan rich yang dikirim bot dengan ${prefix}rich, lalu jalankan ${prefix}rich verify. Proof tertanam maupun sidecar lama untuk pesan itu tidak ditemukan.`);
                return;
            }
            const signatureMetadata = JSON.parse(raw);
            const valid = AIRich.verifySignature({
                publicKey: keys.publicKeyPem,
                signatureMetadata,
                unifiedResponseData: unifiedData,
            });
            await m.reply(valid
                ? `Signature sidecar lama Itsuki VALID (keyId ${signatureMetadata.keyId}, payloadSha256 ${signatureMetadata.payloadSha256.slice(0, 16)}…). Pesan ini benar ditandatangani kunci Itsuki, bukan Meta AI.`
                : 'Signature Itsuki TIDAK valid untuk pesan ini (data berubah atau sidecar tidak cocok).');
            return;
        }
        const text = (runtime?.text ?? '').trim();
        if (!text || sub === 'help') {
            await m.reply(usage(prefix));
            return;
        }
        const rich = new AIRich(suki, {
            signingPrivateKey: keys.privateKeyPem,
            signingKeyId: keys.keyId,
            store,
        });
        rich.setTitle('Itsuki');
        if (['js', 'document', 'doc', 'file'].includes(sub)) {
            const code = text.replace(/^\S+\s*/, '').trim()
                || "console.log('Halo dari Itsuki');";
            rich.addCode('javascript', code);
            rich.addFile(Buffer.from(code, 'utf8'), {
                title: 'code.js',
                fileExtension: 'js',
                mimeType: 'text/javascript',
            });
        } else {
            rich.addText(text);
        }
        const message = await rich.send(m.chat, { forwarded: true });
        const signature = rich.getLastSignature();
        const sentId = rich._lastMessageKey?.id ?? null;
        if (signature && store?.setSetting) {
            const raw = JSON.stringify(signature);
            store.setSetting(LAST_SIGNATURE_SETTING, raw);
            if (sentId) {
                store.setSetting(signatureSettingKey(m.chat, sentId), raw);
            }
        }
        const selfCheck = AIRich.verifyMessageSignature({
            message,
            publicKey: keys.publicKeyPem,
            keyId: keys.keyId,
        });
        await m.reply([
            `Pesan rich terkirim${sentId ? ` (id ${sentId})` : ''}, forwarded: true (isForwarded, forwardingScore 1), ditandatangani Ed25519 Itsuki (keyId ${keys.keyId}).`,
            `payloadSha256: ${signature?.payloadSha256 ?? '-'}`,
            `self-verify: ${selfCheck ? 'VALID' : 'GAGAL'}`,
            `Proof tertanam di pesan (useCase 0). Metadata lengkap: ${prefix}rich sig · public key: ${prefix}rich pubkey · verifikasi: balas pesan rich itu dengan ${prefix}rich verify.`,
        ].join('\n'));
    },
};
