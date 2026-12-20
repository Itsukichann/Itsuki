/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

export default {
    name: 'syncdkey',
    aliases: ['syncdkeys', 'appstatekey'],
    description: 'Periksa kunci app-state (syncd) bot; kunci yang hilang otomatis diminta ke HP (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {object} runtime.suki - Baileys socket.
     */
    async run(m, runtime) {
        const { suki } = runtime;
        const keyId = suki.authState?.creds?.myAppStateKeyId;
        if (!keyId) {
            await m.reply('Kunci app-state: belum ada id kunci aktif. Bot akan meminta share kunci ke HP saat sinkronisasi berikutnya menemukan kunci yang hilang.');
            return;
        }
        const stored = await suki.authState.keys.get('app-state-sync-key', [keyId])
            .catch(() => ({}));
        if (stored?.[keyId]?.keyData?.length) {
            await m.reply('Kunci app-state: ada dan tersimpan. App-state (.appstate) siap dipakai.');
            return;
        }
        await m.reply('Kunci app-state: id aktif tercatat tapi kuncinya hilang dari store. Permintaan share kunci sudah dikirim ke HP; app-state pulih setelah HP membalas, tanpa re-pair.');
    },
};
