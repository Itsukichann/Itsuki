/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * directPath placeholder-marker confirm/guard. Baileys
 * 7.2.4 was checked first: getUrlFromDirectPath builds a URL
 * from any path and downloadContentFromMessage does not
 * reject the `0_0_0_.enc` placeholder; media-integrity.js
 * already flags the exact substring in directPath and
 * thumbnailDirectPath. This module confirms the marker
 * across the other path-bearing fields and its percent-
 * encoded form, and turns it into a guard decision so a
 * placeholder is treated as "upload not ready, re-request"
 * instead of a download attempt against a dead URL. It is
 * pure and side-effect free; wiring it into the download
 * path is a separate core change.
 */

export const PLACEHOLDER_MARKER = '0_0_0_.enc';

const PATH_FIELDS = [
    'directPath',
    'thumbnailDirectPath',
    'artworkDirectPath',
    'url',
    'thumbnailUrl',
];

function markerForm(value) {
    if (typeof value !== 'string' || !value) {
        return undefined;
    }
    if (value.includes(PLACEHOLDER_MARKER)) {
        return 'plain';
    }
    let decoded = value;
    for (let round = 0; round < 2; round += 1) {
        try {
            const next = decodeURIComponent(decoded);
            if (next === decoded) {
                break;
            }
            decoded = next;
        } catch {
            break;
        }
        if (decoded.includes(PLACEHOLDER_MARKER)) {
            return 'percent-encoded';
        }
    }
    return undefined;
}

/**
 * @param {object} body - Media message body.
 * @returns {object} {placeholder, fields: [{field, form}], decision}.
 */
export function directPathMarkerGuard(body) {
    const fields = [];
    for (const field of PATH_FIELDS) {
        const form = markerForm(body?.[field]);
        if (form) {
            fields.push({ field, form });
        }
    }
    const placeholder = fields.length > 0;
    return {
        placeholder,
        fields,
        decision: placeholder ? 'block-download-rerequest' : 'allow',
    };
}

/**
 * @param {object} body - Media message body.
 * @returns {boolean} True when no placeholder marker is present.
 */
export function assertNoPlaceholderMarker(body) {
    return !directPathMarkerGuard(body).placeholder;
}

/**
 * @returns {object} Mock marker checks.
 */
export function directPathMarkerSelfTest() {
    const plain = directPathMarkerGuard({ directPath: '/v/t62/0_0_0_.enc' });
    const encoded = directPathMarkerGuard({
        thumbnailDirectPath: '/v/t62/0%5F0%5F0%5F.enc',
    });
    const artwork = directPathMarkerGuard({ artworkDirectPath: '/x/0_0_0_.enc' });
    const clean = directPathMarkerGuard({ directPath: '/v/t62/real-upload.enc' });
    const empty = directPathMarkerGuard({});
    return {
        plainBlocked: plain.decision === 'block-download-rerequest',
        encodedBlocked: encoded.placeholder && encoded.fields[0]?.form === 'percent-encoded',
        artworkBlocked: artwork.placeholder,
        cleanAllowed: clean.decision === 'allow',
        emptyAllowed: empty.decision === 'allow',
    };
}
