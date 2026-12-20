/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { collectCurveChecks } from '../../lib/curve-canonical.js';

/**
 * @param {string} label - Key label.
 * @param {object} verdict - Verdict from checkCurveKey.
 * @returns {string} Owner-facing verdict line.
 */
function formatVerdict(label, verdict) {
    return `- ${label}: ${verdict.canonical ? 'canonical' : 'TIDAK canonical'} (${verdict.reason})`;
}

export default {
    name: 'curvecheck',
    aliases: ['canonical', 'torsion'],
    description: 'Periksa kunci Curve25519 canonical/bebas torsi: .curvecheck untuk kunci bot, .curvecheck <nomor>, mention, atau balas pesan kontak (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {string[]} [runtime.args] - Words after the command.
     * @param {string} [runtime.prefix] - Command prefix for the usage text.
     */
    async run(m, runtime) {
        const prefix = runtime?.prefix ?? '.';
        const digits = String(runtime?.args?.[0] ?? '').replace(/^\+/, '').replace(/[\s-]/g, '');
        let target;
        if (/^\d{5,15}$/.test(digits)) {
            target = `${digits}@s.whatsapp.net`;
        } else if (m.mentions?.[0]) {
            target = m.mentions[0];
        } else if (m.quoted?.key?.participant || m.quoted?.sender) {
            target = m.quoted.key.participant ?? m.quoted.sender;
        } else if (runtime?.args?.[0]) {
            await m.reply(`Pakai ${prefix}curvecheck untuk kunci bot sendiri, ${prefix}curvecheck <nomor>, mention kontaknya, atau balas pesan kontak dengan ${prefix}curvecheck.`);
            return;
        }
        try {
            const result = await collectCurveChecks(runtime.suki, target);
            const lines = [
                'Pemeriksaan canonical Curve25519 (u < p dan bebas torsi):',
                formatVerdict('identity bot', result.ownIdentity),
                formatVerdict(`signed pre-key bot${result.ownSignedPreKey.keyId !== undefined ? ` id ${result.ownSignedPreKey.keyId}` : ''}`, result.ownSignedPreKey),
            ];
            if (result.target) {
                lines.push('', `Identity kontak dari store (${result.target.wireJid}):`);
                for (const device of result.target.devices) {
                    lines.push(formatVerdict(device.jid, device));
                }
                if (result.target.devices.every((device) => !device.present)) {
                    lines.push('Belum ada identity key kontak itu di store; kirim pesan dulu ke kontak itu, lalu coba lagi.');
                }
            }
            lines.push(
                '',
                'Kunci asli hasil generate selalu canonical; yang gagal berarti encoding rusak atau kunci small-order/twist.',
            );
            await m.reply(lines.join('\n'));
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal memeriksa kunci curve${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
    },
};
