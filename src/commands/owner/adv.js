/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { checkAdvDeviceList } from '../../lib/adv.js';

/**
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} runtime - Command runtime.
 * @returns {string | undefined} Target user JID.
 */
function resolveTarget(m, runtime) {
    const digits = String(runtime?.args?.[0] ?? '').replace(/^\+/, '').replace(/[\s-]/g, '');
    if (/^\d{5,15}$/.test(digits)) {
        return `${digits}@s.whatsapp.net`;
    }
    if (m.mentions?.[0]) {
        return m.mentions[0];
    }
    if (m.quoted?.key?.participant || m.quoted?.sender) {
        return m.quoted.key.participant ?? m.quoted.sender;
    }
    if (!m.isGroup && m.chat.endsWith('@s.whatsapp.net')) {
        return m.chat;
    }
    return undefined;
}

export default {
    name: 'adv',
    aliases: ['devicelist'],
    description: 'Verifikasi ADV signed key-index-list akun ini atau kontak plus record expectedTs anti-rollback persisten: .adv, .adv <nomor>, mention, balas pesan kontak, atau di DM kontak (owner saja).',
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
     */
    async run(m, runtime) {
        const target = resolveTarget(m, runtime);
        try {
            const result = await checkAdvDeviceList(runtime.suki, target, runtime.store);
            const lines = [
                `ADV device-list ${result.own ? 'akun ini' : 'kontak itu'} (${result.wireJid}):`,
            ];
            if (result.kind === 'omitted') {
                lines.push(result.companionWithoutSignedBytes
                    ? 'Server tidak memberi signed key-index-list padahal ada device companion. Itu tanda bahaya menurut WA Web.'
                    : 'Server tidak memberi signed key-index-list; daftarnya primary saja.');
                lines.push(`Device: ${result.devices.map((device) => device.id).join(', ') || '-'}`);
            } else if (result.kind !== 'signed') {
                lines.push(`Signed key-index-list tidak terbaca (${result.kind}).`);
            } else {
                lines.push(result.signatureValid
                    ? `Signature valid, diverifikasi ke ${result.keySource}.`
                    : `Signature TIDAK valid: ${result.signatureReason}. Field di bawah UNVERIFIED.`);
                lines.push(`rawId: ${result.rawId}, currentIndex: ${result.currentIndex}, accountType: ${result.accountType}`);
                lines.push(`validIndexes: ${result.validIndexes.join(', ') || '-'}`);
                lines.push(`timestamp proto: ${result.timestamp}, stanza: ${result.stanzaTimestamp ?? '-'} (${result.timestampMatches ? 'cocok' : 'TIDAK cocok'})`);
                if (result.expectedTimestamp) {
                    lines.push(`expected_ts: ${result.expectedTimestamp}`);
                }
                const ageDays = Math.floor(Date.now() / 1000 - result.timestamp) / 86400;
                lines.push(`umur list: ${ageDays.toFixed(1)} hari (kedaluwarsa ${result.expiryDays} hari, dekat kedaluwarsa dari ${result.expiryDays - result.beforeDays} hari)`);
                for (const fate of result.fates) {
                    lines.push(`- device ${fate.id} keyIndex ${fate.keyIndex ?? '-'}${fate.isHosted ? ' hosted' : ''}: ${fate.kept ? 'dipertahankan' : 'dibuang'} (${fate.reason})`);
                }
                if (result.embeddedKeyPresent && !result.hosted) {
                    lines.push(`accountSignatureKey tertanam ada, ${result.embeddedKeyMatchesPrimary ? 'sama dengan' : 'beda dari'} primary dikenal; WA Web mengabaikannya di jalur normal.`);
                }
            }
            const observation = result.expectedTsObservation;
            if (observation) {
                lines.push(observation.rollback
                    ? `ANTI-ROLLBACK: ${observation.reason}. Record expectedTs tidak diturunkan.`
                    : `expectedTs: ${observation.reason}${observation.persisted ? ' (tersimpan)' : ''}.`);
                if (observation.record?.rollbackCount) {
                    lines.push(`Rollback teramati sejauh ini: ${observation.record.rollbackCount} kali.`);
                }
            }
            lines.push('Record device tidak disimpan/dibersihkan; hanya record expectedTs anti-rollback yang persisten.');
            await m.reply(lines.join('\n'));
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal verifikasi ADV${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
    },
};
