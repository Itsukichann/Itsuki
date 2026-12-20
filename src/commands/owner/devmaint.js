/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    cleanupCorruptSessions,
    deviceMaintenanceStatus,
    runDailyExpiryCheck,
    runPendingDeviceSync,
} from '../../lib/device-maintenance.js';
import { botSessionCleanupDryRun } from '../../lib/retry-guards.js';

/**
 * @param {number} [at] - Epoch ms.
 * @returns {string} WIB timestamp or a dash.
 */
function formatAt(at) {
    if (!at) {
        return '-';
    }
    return new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        dateStyle: 'medium',
        timeStyle: 'short',
    }).format(new Date(at));
}

export default {
    name: 'devmaint',
    aliases: ['devmaintenance'],
    description: 'Perawatan device-list dan sesi: .devmaint, .devmaint expiry, .devmaint sync, .devmaint clean [apply] | botclean (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     * @param {object} runtime.store - Bot store.
     * @param {string[]} [runtime.args] - Words after the command.
     * @param {string} [runtime.prefix] - Command prefix for the usage text.
     */
    async run(m, runtime) {
        const { suki, store } = runtime;
        const prefix = runtime?.prefix ?? '.';
        const action = String(runtime?.args?.[0] ?? '').toLowerCase();
        const keys = suki.authState?.keys;
        try {
            if (action === 'expiry') {
                const outcome = await runDailyExpiryCheck({ suki, store, force: true });
                await m.reply([
                    `Expiry device-list akun ini: ${outcome.verdict.level}`,
                    ...outcome.verdict.reasons.map((reason) => `- ${reason}`),
                    'Detail signed list: .adv',
                ].join('\n'));
                return;
            }
            if (action === 'sync') {
                const outcome = await runPendingDeviceSync({ suki, keys, store, force: true });
                await m.reply([
                    `Resync device-list selesai: ${outcome.users} user, ${outcome.devices} device.`,
                    `Record tersimpan: ${outcome.stored}, ambigu dilewati: ${outcome.ambiguous}${outcome.capped ? ', dibatasi 200 user' : ''}.`,
                ].join('\n'));
                return;
            }
            if (action === 'clean') {
                const apply = String(runtime?.args?.[1] ?? '').toLowerCase() === 'apply';
                const ownUsers = [suki.user?.id, suki.user?.lid]
                    .filter(Boolean)
                    .map((jid) => String(jid).split('@')[0].split(':')[0]);
                const outcome = await cleanupCorruptSessions({ keys, apply, ownUsers });
                const { counts } = outcome;
                const lines = [
                    `Sesi tersimpan: ${counts.total} (terbuka ${counts.open}, tertutup ${counts.closed}, native ${counts.native}, korup ${counts.corrupt}).`,
                ];
                for (const row of outcome.corrupt.slice(0, 20)) {
                    lines.push(`- ${row.id}: ${row.reason}`);
                }
                if (outcome.corrupt.length > 20) {
                    lines.push(`...dan ${outcome.corrupt.length - 20} lagi.`);
                }
                lines.push(apply
                    ? `Apply: ${outcome.deleted} row korup dihapus${outcome.skippedOwn ? `, ${outcome.skippedOwn} milik bot dilewati` : ''}${outcome.capped ? ', dibatasi 100 per apply' : ''}.`
                    : 'Dry-run, tidak ada yang dihapus. Hapus hanya row korup struktural dengan .devmaint clean apply.');
                await m.reply(lines.join('\n'));
                return;
            }
            if (action === 'botclean') {
                const outcome = await botSessionCleanupDryRun(keys);
                await m.reply([
                    'Cleanup sesi @bot (dry-run saja, tidak ada yang dihapus):',
                    `- baris session bot: ${outcome.session}`,
                    `- baris identity bot: ${outcome.identity}`,
                    ...(outcome.examples.length ? outcome.examples.map((entry) => `- ${entry}`) : []),
                    'Purge asli menunggu bentuk alamat @bot terbukti live.',
                ].join('\n'));
                return;
            }
            if (action !== '' && action !== 'status') {
                await m.reply(`Pakai ${prefix}devmaint, ${prefix}devmaint expiry, ${prefix}devmaint sync, atau ${prefix}devmaint clean [apply], atau ${prefix}devmaint botclean.`);
                return;
            }
            const status = deviceMaintenanceStatus(store);
            await m.reply([
                'Perawatan device-list:',
                `Cek expiry harian terakhir: ${formatAt(status.lastExpiryCheckAt)}${status.expiryVerdict ? ` (${status.expiryVerdict.level})` : ''}`,
                ...(status.expiryVerdict?.reasons ?? []).map((reason) => `- ${reason}`),
                status.pendingSync
                    ? `Sync tertunda sejak ${formatAt(status.pendingSync.since)} (${status.pendingSync.marks} tanda), jalan saat koneksi terbuka.`
                    : 'Tidak ada sync tertunda.',
                `Resync terakhir: ${formatAt(status.lastSyncAt)}`,
                `Jalankan manual: ${prefix}devmaint expiry | sync | clean [apply]`,
            ].join('\n'));
        } catch (error) {
            const code = error?.output?.statusCode ?? error?.statusCode;
            await m.reply(`Gagal perawatan device${code ? ` (kode ${code})` : ''}: ${error?.message ?? error}`);
        }
    },
};
