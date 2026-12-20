/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

export default {
    name: 'rotatekey',
    aliases: ['rotatekeys'],
    description: 'Rotasi sender key bot: di grup merotasi kunci grup ini, .rotatekey status merotasi kunci status (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} [runtime.senderKeyRotation] - Sender-key rotation handle.
     * @param {string[]} [runtime.args] - Words after the command.
     * @param {string} [runtime.prefix] - Command prefix for the usage text.
     */
    async run(m, runtime) {
        const prefix = runtime?.prefix ?? '.';
        const rotation = runtime?.senderKeyRotation;
        if (!rotation) {
            await m.reply('Rotasi sender key tidak tersedia.');
            return;
        }
        const target = String(runtime?.args?.[0] ?? '').toLowerCase();
        if (target === 'status') {
            const rotated = await rotation.rotateNow('status@broadcast');
            await m.reply(rotated
                ? 'Sender key status dirotasi. Status berikutnya memakai chain baru.'
                : 'Rotasi sender key status gagal, coba lagi nanti.');
            return;
        }
        if (m.isGroup) {
            const rotated = await rotation.rotateNow(m.chat);
            await m.reply(rotated
                ? 'Sender key grup ini dirotasi. Pesan berikutnya memakai chain baru untuk member saat ini saja.'
                : 'Rotasi sender key grup gagal, coba lagi nanti.');
            return;
        }
        await m.reply(`Jalankan di grup untuk merotasi kunci grup, atau ${prefix}rotatekey status untuk kunci status.`);
    },
};
