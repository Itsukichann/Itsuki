/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import {
    replyButtonsToInteractive,
    buildInteractiveMessage,
    buildListMessage,
    generateWAMessageFromContent,
} from '@whiskeysockets/baileys';
import { BotError } from '../lib/errors.js';

const MAX_BUTTONS = 3;

function fail(message) {
    throw new BotError('invalid-interactive-content', message);
}

function rejectInteractiveMedia() {
    fail('Header media tidak didukung untuk pesan interaktif.');
}

/**
 * Build a keyed interactive message without the generic
 * content dispatch: authoring content goes straight to the
 * list/buttons/interactive builders, then to a keyed message
 * with the quoted context attached. Proto-shaped content or
 * any other shape fails here with a clear error instead of
 * falling through to the media branch.
 *
 * @param {string} jid - Destination JID.
 * @param {import('@whiskeysockets/baileys').AnyMessageContent} content - `replyButtons`, `list`, or `interactive` content.
 * @param {object} options - Generation options.
 * @param {string} options.userJid - Own JID for the message key.
 * @param {import('@whiskeysockets/baileys').WAMessage} [options.quoted] - Message to quote.
 * @returns {Promise<import('@whiskeysockets/baileys').WAMessage>} Keyed message ready to relay.
 */
export async function generateInteractiveMessage(jid, content, { userJid, quoted }) {
    let fragment;
    if (content?.replyButtons) {
        fragment = { interactiveMessage: await buildInteractiveMessage(replyButtonsToInteractive(content.replyButtons), rejectInteractiveMedia) };
    } else if (content?.list) {
        fragment = { listMessage: buildListMessage(content.list) };
    } else if (content?.interactive) {
        fragment = { interactiveMessage: await buildInteractiveMessage(content.interactive, rejectInteractiveMedia) };
    } else {
        fail('Konten interaktif harus membawa replyButtons, list, atau interactive.');
    }
    return generateWAMessageFromContent(jid, fragment, { userJid, quoted });
}

function clean(value, label) {
    if (typeof value !== 'string') {
        fail(`${label} harus berupa teks.`);
    }
    const trimmed = value.trim();
    if (trimmed === '') {
        fail(`${label} tidak boleh kosong.`);
    }
    return trimmed;
}

function cleanButtons(buttons) {
    if (!Array.isArray(buttons) || buttons.length === 0) {
        fail('Berikan setidaknya satu tombol.');
    }
    if (buttons.length > MAX_BUTTONS) {
        fail(`Maksimal ${MAX_BUTTONS} tombol.`);
    }
    const seen = new Set();
    return buttons.map((button) => {
        const text = clean(button?.text, 'Label tombol');
        const id = clean(button?.id, 'Id tombol');
        const key = id.toLowerCase();
        if (seen.has(key)) {
            fail(`Id tombol "${id}" dipakai lebih dari sekali.`);
        }
        seen.add(key);
        return { id, text };
    });
}

function cleanRows(rows) {
    if (!Array.isArray(rows) || rows.length === 0) {
        fail('Setiap section harus punya setidaknya satu baris.');
    }
    return rows.map((row) => {
        const built = {
            id: clean(row?.id, 'Id baris'),
            title: clean(row?.title, 'Judul baris'),
        };
        if (row?.description !== undefined) {
            built.description = clean(row.description, 'Deskripsi baris');
        }
        return built;
    });
}

/**
 * Build sendable `replyButtons` content. A tap replies with the
 * button id as the message body; when the id is a bare command
 * name the router runs that command, and any other id is ignored.
 *
 * @param {object} options - Buttons content.
 * @param {string} options.body - Main text.
 * @param {string} [options.footer] - Footer text.
 * @param {Array<{id: string, text: string}>} options.buttons - Reply buttons, 1 to 3.
 * @returns {import('@whiskeysockets/baileys').AnyMessageContent} Sendable content.
 */
export function buildButtonsContent({ body, footer, buttons }) {
    const content = {
        replyButtons: {
            body: clean(body, 'Teks pesan'),
            buttons: cleanButtons(buttons),
        },
    };
    if (footer !== undefined) {
        content.replyButtons.footer = clean(footer, 'Footer');
    }
    return content;
}

/**
 * Build sendable `list` content. A tap replies with the row id
 * as the message body; when the id is a bare command name the
 * router runs that command, and any other id is ignored.
 *
 * @param {object} options - List content.
 * @param {string} options.body - Main text.
 * @param {string} options.buttonText - Label of the button that opens the list.
 * @param {Array<{title?: string, rows: Array<{id: string, title: string, description?: string}>}>} options.sections - List sections.
 * @param {string} [options.title] - List title.
 * @param {string} [options.footer] - Footer text.
 * @returns {import('@whiskeysockets/baileys').AnyMessageContent} Sendable content.
 */
export function buildListContent({ body, buttonText, sections, title, footer }) {
    if (!Array.isArray(sections) || sections.length === 0) {
        fail('Berikan setidaknya satu section.');
    }
    const seen = new Set();
    const checked = sections.map((section) => {
        const rows = cleanRows(section?.rows);
        for (const row of rows) {
            const key = row.id.toLowerCase();
            if (seen.has(key)) {
                fail(`Id baris "${row.id}" dipakai lebih dari sekali.`);
            }
            seen.add(key);
        }
        const built = { rows };
        if (section?.title !== undefined) {
            built.title = clean(section.title, 'Judul section');
        }
        return built;
    });
    const content = {
        list: {
            body: clean(body, 'Teks pesan'),
            buttonText: clean(buttonText, 'Teks tombol list'),
            sections: checked,
        },
    };
    if (title !== undefined) {
        content.list.title = clean(title, 'Judul list');
    }
    if (footer !== undefined) {
        content.list.footer = clean(footer, 'Footer');
    }
    return content;
}

function splitSegments(text, label) {
    const segments = text.split('|').map((part) => part.trim());
    if (segments.some((part) => part === '')) {
        fail(`${label} tidak boleh punya segmen kosong.`);
    }
    return segments;
}

/**
 * Parse `.tombol` text: body, then `label:id` buttons separated
 * by `|`. A button without `:` uses its label as its id.
 *
 * @param {string} text - Command text after the command name.
 * @returns {{body: string, buttons: Array<{id: string, text: string}>}} Parsed spec.
 */
export function parseButtonsSpec(text) {
    const segments = splitSegments(clean(text, 'Argumen'), 'Perintah tombol');
    if (segments.length < 2) {
        fail('Berikan teks dan setidaknya satu tombol, dipisah |.');
    }
    const buttons = segments.slice(1).map((segment) => {
        const colon = segment.indexOf(':');
        if (colon === -1) {
            return { text: segment, id: segment };
        }
        return {
            text: segment.slice(0, colon).trim(),
            id: segment.slice(colon + 1).trim(),
        };
    });
    return { body: segments[0], buttons };
}

function parseListRow(segment) {
    const first = segment.indexOf(':');
    if (first === -1) {
        return { title: segment, id: segment };
    }
    const title = segment.slice(0, first).trim();
    const rest = segment.slice(first + 1).trim();
    const second = rest.indexOf(':');
    if (second === -1) {
        return { title, id: rest };
    }
    return {
        title,
        id: rest.slice(0, second).trim(),
        description: rest.slice(second + 1).trim(),
    };
}

/**
 * Parse `.list` text: body, button text, then sections separated
 * by `|`, each section a title followed by `;`-separated rows of
 * `title:id:description`, where the id and description are optional.
 *
 * @param {string} text - Command text after the command name.
 * @returns {{body: string, buttonText: string, sections: Array<{title: string, rows: Array<{id: string, title: string, description?: string}>}>}} Parsed spec.
 */
export function parseListSpec(text) {
    const segments = splitSegments(clean(text, 'Argumen'), 'Perintah list');
    if (segments.length < 3) {
        fail('Berikan teks, teks tombol, dan setidaknya satu section, dipisah |.');
    }
    const sections = segments.slice(2).map((segment) => {
        const parts = segment.split(';').map((part) => part.trim());
        if (parts.some((part) => part === '')) {
            fail('Section tidak boleh punya bagian kosong.');
        }
        return { title: parts[0], rows: parts.slice(1).map(parseListRow) };
    });
    return { body: segments[0], buttonText: segments[1], sections };
}

/**
 * Group registered features into list sections by category, in
 * first-appearance order. Each row id is the bare feature name,
 * so a tap runs that command through the router.
 *
 * @param {Array<{name: string, aliases?: string[], description?: string, category?: string}>} features - Registered features.
 * @param {string} prefix - Prefix shown in row titles.
 * @returns {Array<{title: string, rows: Array<{id: string, title: string, description?: string}>}>} List sections.
 */
export function buildMenuSections(features, prefix) {
    const sections = [];
    const byCategory = new Map();
    for (const feature of features) {
        const category = typeof feature.category === 'string' && feature.category !== ''
            ? feature.category
            : 'general';
        let section = byCategory.get(category);
        if (section === undefined) {
            section = { category, title: category[0].toUpperCase() + category.slice(1), rows: [] };
            byCategory.set(category, section);
            sections.push(section);
        }
        const aliases = (feature.aliases ?? [])
            .map((alias) => `${prefix}${alias}`)
            .join(', ');
        const aliasSuffix = aliases === '' ? '' : ` (alias: ${aliases})`;
        const detail = `${feature.description ?? ''}${aliasSuffix}`.trim();
        const row = { id: feature.name, title: `${prefix}${feature.name}` };
        if (detail !== '') {
            row.description = detail;
        }
        section.rows.push(row);
    }
    return sections;
}
