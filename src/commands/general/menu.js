/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { buildListContent, buildMenuSections } from '../../core/interactive.js';

const require = createRequire(import.meta.url);

function baileysVersion() {
    try {
        return require('@whiskeysockets/baileys/package.json').version;
    } catch {
        return 'tidak diketahui';
    }
}

async function databaseSize() {
    try {
        const { size } = await stat('session/store.sqlite');
        return size >= 1024 * 1024
            ? `${(size / 1024 / 1024).toFixed(2).replace('.', ',')} MB`
            : `${(size / 1024).toFixed(2).replace('.', ',')} KB`;
    } catch {
        return 'tidak diketahui';
    }
}

// Brand accent: Coral Red #E45D65. WhatsApp message text cannot be
// colored, so the identity lives in the copy, not in decoration.
const DISPLAY_CATEGORIES = {
    downloader: { title: 'Downloader', description: 'Download media and files from supported platforms' },
    general: { title: 'General', description: 'Everyday features for everyone' },
    group: { title: 'Group', description: 'Group management and features' },
    interactive: { title: 'Interactive', description: 'Buttons and list messages' },
    owner: { title: 'Owner', description: 'Owner-only controls' },
    social: { title: 'Social', description: 'Search, stalk, and download from social platforms' },
    sticker: { title: 'Sticker', description: 'Create stickers and sticker packs' },
    tools: { title: 'Tools', description: 'Convert, upload, and utility tools' },
};

function formatUptime(seconds) {
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const parts = [];
    if (days > 0) {
        parts.push(`${days} day${days === 1 ? "" : "s"}`);
    }
    if (hours > 0) {
        parts.push(`${hours} hour${hours === 1 ? "" : "s"}`);
    }
    parts.push(`${minutes} minute${minutes === 1 ? "" : "s"}`);
    return parts.join(' ');
}

/**
 * Show the command menu as plain text, grouped by display
 * category. Commands come from the registry, never a hardcoded
 * inventory.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results and runtime handles.
 * @param {string} opts.prefix - The prefix the sender used.
 * @param {string[]} opts.args - Optional category name.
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
    async run(m, { prefix, args, features }) {
        const listed = features.listFeatures();
        if (listed.length === 0) {
            await m.reply('Tidak ada perintah yang terdaftar.');
            return;
        }
        const sections = buildMenuSections(listed, prefix).map((section) => ({
            ...section,
            display: DISPLAY_CATEGORIES[section.category] ?? {
                title: section.title,
                description: `${section.rows.length} commands`,
            },
        }));
        const wanted = (args[0] ?? '').toLowerCase();
        const chosen = sections.find((section) => section.category === wanted);
        if (chosen) {
            const lines = [
                `*${chosen.display.title}*`,
                `_${chosen.display.description}_`,
                '',
            ];
            chosen.rows.forEach((row, index) => {
                const branch = index === 0 ? '┌' : index === chosen.rows.length - 1 ? '└' : '│';
                lines.push(`${branch}  ◎  ${row.title}`);
            });
            lines.push('');
            lines.push('_Your personal WhatsApp assistant._');
            await m.reply(lines.join('\n'));
            return;
        }
        const name = m.pushName ? ` ${m.pushName}` : '';
        const now = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Jakarta',
            weekday: 'long',
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
        }).format(new Date());
        const info = (label, value) => `◎ *${label}* : ${value}`;
        const body = [
            `Hey there${name}!`,
            '',
            'What are you looking for today?',
            '',
            info('Runtime', formatUptime(process.uptime())),
            info('Version', '0.1.0'),
            info('Baileys', baileysVersion()),
            info('Node.js', process.versions.node),
            info('Prefix', prefix),
            info('Time', `${now} WIB`),
            info('Memory', `${Math.round(process.memoryUsage().rss / 1024 / 1024)} MB`),
            info('Database', await databaseSize()),
            info('Commands', `${listed.length} commands, ${sections.length} categories`),
            '',
            'Take your pick!',
        ].join('\n');
        try {
            await m.replyInteractive(buildListContent({
                body,
                footer: 'Your personal WhatsApp assistant.',
                buttonText: '• Explore Features',
                sections: [{
                    title: 'A little something for everyone.',
                    rows: sections.map((section) => ({
                        id: `${prefix}menu ${section.category}`,
                        title: section.display.title,
                        description: section.display.description,
                    })),
                }],
            }));
        } catch {
            const lines = [body, ''];
            for (const section of sections) {
                lines.push(`*${section.display.title}*`);
                lines.push(`_${section.display.description}_`);
                lines.push('');
                for (const row of section.rows) {
                    lines.push(`*${row.title}*`);
                    if (row.description) {
                        lines.push(row.description);
                    }
                    lines.push('');
                }
            }
            await m.reply(lines.join('\n').trimEnd());
        }
    },
};
