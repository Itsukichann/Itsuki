/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

export default {
    botName: 'Itsuki',
    logLevel: 'info',
    prefixes: ['.'],
    mainPrefix: '.',
    staff: { owners: [], admins: [] },
    auth: {
        method: 'pairing',
        pairingNumber: '',
        customCode: '',
        useCustomCode: false,
    },
    toggles: {
        markOnlineOnConnect: true,
        autoImportGroupHistory: true,
        autoShareGroupHistory: true,
        // Status session split mode: 0 = disabled, 1 = receiver,
        // 2 = sender, 3 = forced. Modes 1 and 2 behave the same
        // in Baileys 7.2.0; leave unset for the Baileys default (1).
        // statusSessionMode: 1,
        // Voice/video calls via baileys-voip. The call manager is
        // created only when this is true; restart after changing
        // it. Requires the baileys-voip and node-datachannel
        // dependencies.
        // calls: true,
    },
    calls: {
        // Record calls only when enabled with `.voip record on`; off by default.
        record: false,
        maxMediaMB: 100,
        defaultAudio: '',
        defaultVideo: '',
    },
    sticker: {
        // Watermark defaults for `.sticker`; per-command text
        // overrides them (`pack | author`).
        packName: 'Itsukichan',
        author: 'bot♡',
    },
    antiSpam: {
        windowMs: 10_000,
        maxCommands: 5,
    },
    messages: {
        retentionMaxPerChat: 200,
        retentionMaxAgeDays: 30,
        groupMetadataTtlMs: 5 * 60 * 1000,
        // Retry cache for sent messages: Baileys defaults are 256
        // entries with no expiry; add recentMessageCacheTtlMs (ms)
        // to expire entries.
        recentMessageCacheMax: 256,
    },
};
