/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Toggle member reports to group admins. The app has no
 * toggle for this in group permissions; the w:g2 iq accepts
 * allow_admin_reports and not_allow_admin_reports tags, the
 * same tags the server sends back in group notifications.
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
    await suki.query({
        tag: 'iq',
        attrs: {
            id: suki.generateMessageTag(),
            type: 'set',
            to: m.chat,
            xmlns: 'w:g2',
        },
        content: [{
            tag: mode === 'on' ? 'allow_admin_reports' : 'not_allow_admin_reports',
            attrs: {},
        }],
    });
    await m.reply(mode === 'on' ? 'Laporan ke admin aktif.' : 'Laporan ke admin nonaktif.');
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
