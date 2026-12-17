/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { sendFileByType, setProcessing } from '../../lib/media-helpers.js';
import { loadScraper } from '../../scrapers/index.js';

function formatSize(bytes) {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

export default {
    name: 'npm',
    aliases: ['npmdl'],
    description: 'Search npm packages or download a package tarball',
    category: 'downloader',
    owner: false,
    admin: false,
    groupOnly: false,
    cooldown: 10000,
    /**
     * @param {import('../../core/context.js').MessageContext} m - Message context.
     * @param {object} runtime - Command runtime.
     * @param {string} [runtime.text] - Command text after the command name.
     */
    async run(m, runtime) {
        const text = (runtime?.text ?? m.quoted?.text ?? '').trim();
        if (!text) {
            await m.reply('Kirim .npm search <kata kunci> untuk mencari, atau .npm <nama package> / link npmjs.com untuk download. Bisa juga .npm nama@versi.');
            return;
        }
        await setProcessing(m, true);
        try {
            const { parsePackageSpec, searchPackages, downloadPackage } = await loadScraper('npm');
            if (/^search\s+/i.test(text)) {
                const query = text.replace(/^search\s+/i, '');
                const results = await searchPackages(query);
                if (results.length === 0) {
                    await m.reply(`Tidak ada package npm untuk "${query}".`);
                    return;
                }
                const lines = results.map((pkg, index) => {
                    const description = (pkg.description ?? '').slice(0, 80);
                    return `${index + 1}. ${pkg.name}@${pkg.version}${description ? ` - ${description}` : ''}`;
                });
                await m.reply(`Hasil pencarian npm untuk "${query}":\n\n${lines.join('\n')}\n\nDownload dengan .npm <nama package>.`);
                return;
            }
            const spec = parsePackageSpec(text);
            if (!spec) {
                await m.reply('Nama package tidak dikenali. Contoh: .npm baileys, .npm @whiskeysockets/baileys@7.2.2, atau link npmjs.com.');
                return;
            }
            const file = await downloadPackage(spec.name, spec.version);
            await sendFileByType(m, file, `${spec.name}@${file.version} (${formatSize(file.size)})`);
        } catch (error) {
            await m.reply(`Gagal dari npm: ${error instanceof Error ? error.message : 'kesalahan tidak dikenal'}`);
        } finally {
            await setProcessing(m, false);
        }
    },
};
