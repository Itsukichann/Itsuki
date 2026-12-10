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
    },
};
