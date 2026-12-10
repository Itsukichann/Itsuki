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
        desktopBrowser: false,
        markOnlineOnConnect: true,
        autoImportGroupHistory: true,
        autoShareGroupHistory: true,
        // Status session split mode: 0 = disabled, 1 = receiver,
        // 2 = sender, 3 = forced. Modes 1 and 2 behave the same
        // in Baileys 7.2.0; leave unset for the Baileys default (1).
        // statusSessionMode: 1,
    },
    sticker: {},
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
