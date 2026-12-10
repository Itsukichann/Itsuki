/**
 * Owner-only store probe: row counts for contacts, labels,
 * messages, and LID mappings, proving the store is live.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results and runtime handles.
 * @param {import('../../store/index.js').StoreHandle} opts.store - Own store facade.
 */
export default {
    name: 'diag',
    aliases: [],
    description: 'Periksa baris store (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 0,
    async run(m, { store }) {
        const counts = store.getCounts();
        await m.reply([
            'Diagnostik store:',
            `Kontak: ${counts.contacts}`,
            `Label: ${counts.labels}`,
            `Pesan: ${counts.messages}`,
            `LID mapping: ${counts.lidMappings}`,
        ].join('\n'));
    },
};
