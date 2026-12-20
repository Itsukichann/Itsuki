/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    auditSessionHygiene,
    sessionHygieneMockSelfTest,
} from '../../lib/session-hygiene-audit.js';

export default {
    name: 'sessionhygiene',
    aliases: ['hygiene', 'storeaudit'],
    description: 'Audit hygiene lintas kategori Signal store (read-only, id saja); .sessionhygiene mock untuk self-test (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    async run(m, runtime) {
        if (String(runtime?.args?.[0] ?? '').toLowerCase() === 'mock') {
            const result = await sessionHygieneMockSelfTest();
            await m.reply([
                `Self-test audit hygiene sesi: ${result.ok ? 'lulus' : 'GAGAL'}`,
                ...result.checks.map((check) => `- ${check}`),
            ].join('\n'));
            return;
        }
        try {
            const ownUsers = [runtime?.suki?.user?.id, runtime?.suki?.user?.lid]
                .filter(Boolean)
                .map((jid) => String(jid).split('@')[0].split(':')[0]);
            const audit = await auditSessionHygiene({
                keys: runtime?.suki?.authState?.keys,
                ownUsers,
            });
            const lines = [
                'Audit hygiene Signal store (read-only, hanya id baris):',
                `- baris per kategori: ${Object.entries(audit.counts).map(([name, count]) => `${name} ${count}`).join(', ')}`,
                `- sesi malformed: ${audit.malformedSessionCount}${audit.malformedSessionIds.length ? ` (${audit.malformedSessionIds.join(', ')})` : ''}, status-scoped: ${audit.statusScopedSessions}, milik bot: ${audit.ownSessions}`,
                `- user sesi tanpa record device-list: ${audit.sessionUsersWithoutDeviceListCount}${audit.sessionUsersWithoutDeviceList.length ? ` (contoh ${audit.sessionUsersWithoutDeviceList.join(', ')})` : ''}`,
                `- device-list tanpa sesi: ${audit.deviceListUsersWithoutSession.length ? audit.deviceListUsersWithoutSession.join(', ') : 'tidak ada di contoh'}`,
                `- identity tanpa sesi: ${audit.identityWithoutSessionCount}, sesi tanpa identity: ${audit.sessionWithoutIdentityCount}`,
                audit.preKeyRange
                    ? `- prekey id ${audit.preKeyRange.min}-${audit.preKeyRange.max}, gap ${audit.preKeyRange.gaps}`
                    : '- prekey: tidak ada baris',
            ];
            if (audit.unavailable.length) {
                lines.push(`- kategori tidak bisa dilist: ${audit.unavailable.join(', ')}`);
            }
            lines.push('Temuan adalah sinyal, bukan bukti korup: device-list yang belum pernah diambil dan identity tanpa sesi setelah reset itu normal. Tidak ada yang dihapus/diubah; pembersihan tetap urusan .sessionsweep/.devmaint.');
            await m.reply(lines.join('\n'));
        } catch (error) {
            await m.reply(`Gagal audit hygiene sesi: ${error?.message ?? error}`);
        }
    },
};
