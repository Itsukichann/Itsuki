import { updateGroupProperty } from '../../lib/group-property.js';

/**
 * Toggle member reports to group admins. The app has no
 * toggle for this in group permissions; MEX accepts it.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {object} [opts.suki] - Baileys socket.
 * @param {string[]} [opts.args] - Command arguments.
 * @param {string} [opts.prefix] - Command prefix for the usage line.
 */
export async function runAdminReports(m, { suki, args = [], prefix = '.' }) {
    const mode = args[0]?.toLowerCase();
    if (mode !== 'on' && mode !== 'off') {
        await m.reply(`Cara pakai: ${prefix}adminreports on/off`);
        return;
    }
    const accepted = await updateGroupProperty(suki, m.chat, {
        allow_admin_reports: mode === 'on',
    });
    await m.reply(accepted
        ? (mode === 'on' ? 'Laporan ke admin aktif.' : 'Laporan ke admin nonaktif.')
        : 'Server menolak perubahan laporan ke admin.');
}

export default {
    name: 'adminreports',
    description: 'Aktifkan atau matikan laporan anggota ke admin grup.',
    category: 'group',
    groupOnly: true,
    admin: true,
    cooldown: 3000,
    run: runAdminReports,
};
