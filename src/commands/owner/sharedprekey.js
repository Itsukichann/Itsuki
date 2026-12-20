/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { probeSharedPrekeyBundle } from '../../lib/shared-prekey-probe.js';

/**
 * @param {object} meta - Key metadata from the probe.
 * @returns {string} Short key description without key material.
 */
function formatKey(meta) {
    if (!meta) {
        return 'tidak ada';
    }
    const id = meta.keyId !== undefined ? `id ${meta.keyId}, ` : '';
    const signature = meta.signatureBytes !== undefined
        ? `, signature ${meta.signatureBytes} byte`
        : '';
    return `${id}${meta.bytes} byte${signature}, canonical ${meta.canonical ? 'ya' : 'TIDAK'}, fingerprint ${meta.fingerprint ?? '-'}`;
}

/**
 * @param {object} result - Result from probeSharedPrekeyBundle.
 * @returns {string} Owner-facing result lines.
 */
function formatResult(result) {
    const lines = [
        `Probe shared pre-key bundle (${result.jid}):`,
        `AB prop wass_bot_single_prekey_stateless_session_web: ${result.abProp ?? 'tidak ada'}`,
    ];
    if (result.bundles.length === 0) {
        lines.push('Server tidak mengembalikan bundle apa pun.');
    }
    for (const entry of result.bundles) {
        if (entry.error) {
            lines.push(`- ${entry.jid ?? result.jid}: error${entry.error.code ? ` ${entry.error.code}` : ''}${entry.error.text ? ` ${entry.error.text}` : ''}`);
            continue;
        }
        lines.push(
            `- ${entry.jid ?? result.jid}: registration id ${entry.registrationId ?? '?'}`,
            `  identity: ${formatKey(entry.identity)}`,
            `  signed pre-key: ${formatKey(entry.signedPreKey)}`,
            `  one-time pre-key: ${formatKey(entry.preKey)}`,
            `  device-identity: ${entry.deviceIdentityBytes} byte, pqkey: ${entry.hasPqKey ? 'ada' : 'tidak ada'}`,
            `  tag anak: ${entry.childTags.join(', ') || '-'}`,
        );
    }
    lines.push(
        '',
        'WA Web memakai bundle tunggal ini untuk sesi stateless ke bot simple-signal: sesi baru per pesan, one-time key dipaksa kosong, bundle di-cache 36 jam.',
        'Probe ini read-only: tidak membuat atau menyimpan sesi. Fetch bundle bisa memakai satu one-time pre-key 1@bot di server.',
    );
    return lines.join('\n');
}

export default {
    name: 'sharedprekey',
    aliases: ['spbundle', 'botbundle'],
    description: 'Probe shared pre-key bundle 1@bot untuk sesi stateless bot: .sharedprekey (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 30000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     */
    async run(m, runtime) {
        try {
            const result = await probeSharedPrekeyBundle(runtime.suki);
            await m.reply(formatResult(result));
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal probe shared pre-key bundle${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
    },
};
