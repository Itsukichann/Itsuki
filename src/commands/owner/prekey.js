/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { MIN_PREKEY_COUNT, preKeyHealth } from '../../lib/prekey-health.js';

/**
 * @param {object} health - Snapshot from preKeyHealth.
 * @returns {string} Owner-facing status lines.
 */
function formatHealth(health) {
    const lines = ['Kesehatan pre-key:'];
    if (health.serverCount === undefined) {
        lines.push(`Pre-key di server: gagal dibaca (${health.countError})`);
    } else {
        const low = health.serverCount <= MIN_PREKEY_COUNT
            ? ' (rendah, perlu upload)'
            : '';
        lines.push(`Pre-key di server: ${health.serverCount}${low}`);
    }
    lines.push(health.digestOk
        ? 'Digest key bundle: ok'
        : `Digest key bundle: gagal (${health.digestError})`);
    lines.push(`Signed pre-key id: ${health.signedPreKeyId ?? 'tidak diketahui'}`);
    if (health.nextPreKeyId !== undefined) {
        lines.push(`Pre-key id berikutnya: ${health.nextPreKeyId}`);
    }
    if (health.firstUnuploadedPreKeyId !== undefined) {
        lines.push(`Pre-key belum terupload mulai id: ${health.firstUnuploadedPreKeyId}`);
    }
    return lines.join('\n');
}

export default {
    name: 'prekey',
    aliases: ['prekeys'],
    description: 'Periksa kesehatan pre-key Signal bot: .prekey, .prekey upload, .prekey rotate (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {string[]} [runtime.args] - Words after the command.
     * @param {string} [runtime.prefix] - Command prefix for the usage text.
     */
    async run(m, runtime) {
        const { suki } = runtime;
        const prefix = runtime?.prefix ?? '.';
        const action = String(runtime?.args?.[0] ?? '').toLowerCase();
        try {
            if (action === 'upload') {
                await suki.uploadPreKeys();
                await m.reply(`Pre-key terupload.\n\n${formatHealth(await preKeyHealth(suki))}`);
                return;
            }
            if (action === 'rotate') {
                await suki.rotateSignedPreKey();
                await m.reply(`Signed pre-key dirotasi.\n\n${formatHealth(await preKeyHealth(suki))}`);
                return;
            }
            if (action !== '' && action !== 'status') {
                await m.reply(`Pakai ${prefix}prekey, ${prefix}prekey upload, atau ${prefix}prekey rotate.`);
                return;
            }
            await m.reply(formatHealth(await preKeyHealth(suki)));
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal memeriksa pre-key${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
    },
};
