import { buildListContent, buildMenuSections } from '../../core/interactive.js';

/**
 * List the commands registered in the loader registry as an
 * interactive list message. Only commands that exist are listed;
 * the list comes from the registry passed in the run options,
 * never from the filesystem. Tapping a row runs that command.
 * When sending the list fails, the same listing is sent as
 * plain text instead.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results and runtime handles.
 * @param {string} opts.prefix - The prefix the sender used.
 * @param {import('../../plugins/loader.js').FeatureRegistry} opts.features - Loaded plugin registry.
 */
export default {
    name: 'menu',
    aliases: ['help'],
    description: 'Tampilkan daftar perintah.',
    category: 'general',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 0,
    async run(m, { prefix, features }) {
        const listed = features.listFeatures();
        if (listed.length === 0) {
            await m.reply('Tidak ada perintah yang terdaftar.');
            return;
        }
        const sendText = async () => {
            const lines = ['Daftar perintah:'];
            for (const feature of listed) {
                const aliases = (feature.aliases ?? [])
                    .map((alias) => `${prefix}${alias}`)
                    .join(', ');
                const aliasSuffix = aliases === '' ? '' : ` (alias: ${aliases})`;
                const description = feature.description ? ` — ${feature.description}` : '';
                lines.push(`${prefix}${feature.name}${aliasSuffix}${description}`);
            }
            await m.reply(lines.join('\n'));
        };
        try {
            await m.replyInteractive(buildListContent({
                body: 'Daftar perintah — ketuk salah satu untuk menjalankannya.',
                buttonText: 'Lihat perintah',
                sections: buildMenuSections(listed, prefix),
            }));
        } catch {
            await sendText();
        }
    },
};
