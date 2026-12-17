/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

const BLOCKED_TERMS = [
    'itsuki',
    'nakano',
    '中野五月',
    '五月',
];

function normalize(text) {
    return String(text ?? '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/0/g, 'o')
        .replace(/1/g, 'i')
        .replace(/3/g, 'e')
        .replace(/4/g, 'a')
        .replace(/5/g, 's')
        .replace(/7/g, 't')
        .replace(/@/g, 'a')
        .replace(/\$/g, 's')
        .replace(/[^a-z0-9\u3040-\u30ff\u3400-\u9fff]/g, '');
}

export function isBlockedQuery(query) {
    const normalized = normalize(query);
    return BLOCKED_TERMS.some(term => normalized.includes(normalize(term)));
}

const ADULT_TERMS = [
    'nsfw', 'hentai', 'porn', 'xxx', 'r18', '18+', 'adult', 'lewd',
    'ecchi', 'erotic', 'nude', 'naked', 'sex', 'horny', 'goon',
    'patreon', 'onlyfans', 'fansly', 'swimsuit', 'bikini', 'exclusive set', '限定セット',
];

export function isAdultContent(text) {
    const normalized = normalize(text);
    return ADULT_TERMS.some(term => normalized.includes(normalize(term)));
}
