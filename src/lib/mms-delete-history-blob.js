/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * MMS DELETE for a history-sync blob, mock descriptor only.
 * Baileys 7.2.4 was checked first: it uploads/downloads MMS
 * media (waUploadToServer, downloadContentFromMessage) but
 * exposes no MMS delete operation. This module only builds
 * and validates the request shape a delete would take, with
 * the auth value and full path redacted. There is deliberately
 * no network code here and no execution path: planMmsDelete
 * returns a dry-run descriptor and executeMmsDelete always
 * refuses. A live delete must never be wired from this file
 * without a separate, explicit decision.
 */

const HISTORY_TYPES = new Set(['md-msg-hist', 'history', 'hist_sync']);
const HANDLE_PATTERN = /^[A-Za-z0-9._-]{8,256}$/;

/**
 * Build a redacted dry-run descriptor for deleting one
 * history blob. Refuses non-history media types.
 *
 * @param {{mediaType: string, handle: string, directPath?: string}} target - Blob identity.
 * @returns {object} Dry-run descriptor; contains no auth or full path.
 */
export function planMmsDelete({ mediaType, handle, directPath } = {}) {
    if (!HISTORY_TYPES.has(mediaType)) {
        throw new Error(`refusing non-history media type: ${mediaType ?? 'missing'}`);
    }
    if (!HANDLE_PATTERN.test(handle ?? '')) {
        throw new Error('handle shape invalid');
    }
    return {
        dryRun: true,
        method: 'DELETE',
        mediaType,
        handlePrefix: handle.slice(0, 8),
        handleLength: handle.length,
        directPathPresent: Boolean(directPath),
        directPathRedacted: directPath ? '/<redacted>' : undefined,
        headerNames: ['Authorization', 'Content-Type'],
        authIncluded: false,
        executed: false,
    };
}

/**
 * Live execution is intentionally impossible from this module.
 *
 * @returns {never} Always throws.
 */
export function executeMmsDelete() {
    throw new Error('MMS delete is mock-only in this module; live delete refused');
}

/**
 * @returns {object} Mock descriptor and refusal checks.
 */
export function mmsDeleteSelfTest() {
    const plan = planMmsDelete({
        mediaType: 'md-msg-hist',
        handle: 'mock-handle-0123456789',
        directPath: '/mock/history-blob.enc',
    });
    const refuses = (fn) => {
        try {
            fn();
            return false;
        } catch {
            return true;
        }
    };
    return {
        plan,
        nonHistoryRefused: refuses(() => planMmsDelete({
            mediaType: 'image',
            handle: 'mock-handle-0123456789',
        })),
        badHandleRefused: refuses(() => planMmsDelete({
            mediaType: 'md-msg-hist',
            handle: 'x',
        })),
        executeRefused: refuses(() => executeMmsDelete()),
    };
}
