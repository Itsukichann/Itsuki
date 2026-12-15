/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { sendFileByType, setProcessing } from '../../lib/media-helpers.js';

const REGISTRY = 'https://registry.npmjs.org';
const MAX_BYTES = 100 * 1024 * 1024;
const HEADERS = { 'User-Agent': 'itsuki-whatsapp-bot' };

function formatSize(bytes) {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

function parsePackageSpec(text) {
    const url = /npmjs\.com\/package\/((?:@[\w.-]+\/)?[\w.-]+)(?:\/v\/([\w.-]+))?/i.exec(text);
    if (url) {
        return { name: url[1], version: url[2] ?? null };
    }
    const spec = /^((?:@[\w.-]+\/)?[\w.-]+)(?:@([\w.-]+))?$/.exec(text.trim());
    return spec ? { name: spec[1], version: spec[2] ?? null } : null;
}

async function searchPackages(query) {
    const res = await fetch(`${REGISTRY}/-/v1/search?text=${encodeURIComponent(query)}&size=250`, {
        headers: HEADERS,
        signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) {
        throw new Error(`npm menolak permintaan (status ${res.status})`);
    }
    const data = await res.json();
    return data.objects.map((entry) => entry.package);
}

async function downloadPackage(name, version) {
    const res = await fetch(`${REGISTRY}/${encodeURIComponent(name)}`, {
        headers: HEADERS,
        signal: AbortSignal.timeout(60000),
    });
    if (res.status === 404) {
        throw new Error(`package ${name} tidak ditemukan di npm`);
    }
    if (!res.ok) {
        throw new Error(`npm menolak permintaan (status ${res.status})`);
    }
    const info = await res.json();
    const wanted = version ?? info['dist-tags']?.latest;
    const release = info.versions?.[wanted];
    if (!release?.dist?.tarball) {
        throw new Error(`versi ${wanted} dari ${name} tidak ditemukan`);
    }
    const tarball = await fetch(release.dist.tarball, {
        headers: HEADERS,
        signal: AbortSignal.timeout(180000),
    });
    if (!tarball.ok || !tarball.body) {
        throw new Error(`unduhan tarball gagal (status ${tarball.status})`);
    }
    const chunks = [];
    let total = 0;
    for await (const chunk of tarball.body) {
        total += chunk.length;
        if (total > MAX_BYTES) {
            throw new Error('package npm terlalu besar untuk dikirim');
        }
        chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    const fileName = release.dist.tarball.split('/').pop();
    return { name: fileName, size: bytes.length, bytes, version: wanted };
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
