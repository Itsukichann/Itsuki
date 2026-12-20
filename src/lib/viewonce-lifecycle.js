/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * View-once lifecycle classifier, read-only. Baileys 7.2.4
 * checked first: extractMessageContent unwraps view-once
 * wrappers and the proto carries the wrapper types, but no
 * lifecycle state is exposed. This module classifies what the
 * stored payload itself proves (wrapper, inner media kind,
 * ephemeral context, placeholder) and reports opened/expired
 * as unknown unless a field in the payload says so; it never
 * opens, downloads, or re-sends the media.
 */

const WRAPPERS = [
    'viewOnceMessageV2Extension',
    'viewOnceMessageV2',
    'viewOnceMessage',
];
const MEDIA_KEYS = [
    'imageMessage',
    'videoMessage',
    'audioMessage',
    'documentMessage',
    'stickerMessage',
];

function unwrapEphemeral(message) {
    let content = message;
    let ephemeral = false;
    for (let depth = 0; depth < 4; depth += 1) {
        if (content?.ephemeralMessage?.message) {
            ephemeral = true;
            content = content.ephemeralMessage.message;
        } else {
            break;
        }
    }
    return { content, ephemeral };
}

/**
 * @param {object} message - Decoded proto.IMessage-like object.
 * @returns {object} Lifecycle classification.
 */
export function classifyViewOnceLifecycle(message) {
    const { content, ephemeral } = unwrapEphemeral(message ?? {});
    const wrapper = WRAPPERS.find((key) => content?.[key]?.message);
    const inner = wrapper ? content[wrapper].message : content;
    const mediaKey = MEDIA_KEYS.find((key) => inner?.[key]);
    const media = mediaKey ? inner[mediaKey] : undefined;
    const flagged = media?.viewOnce === true || inner?.viewOnce === true;
    const placeholder = Boolean(content?.placeholderMessage
        || inner?.placeholderMessage);
    const expiration = media?.contextInfo?.expiration
        ?? inner?.contextInfo?.expiration;
    const stage = placeholder
        ? 'placeholder-awaiting-resend'
        : wrapper
            ? 'wrapped-view-once'
            : flagged
                ? 'flagged-view-once-unwrapped'
                : 'not-view-once';
    return {
        stage,
        wrapper: wrapper ?? null,
        mediaKind: mediaKey ? mediaKey.replace(/Message$/, '') : null,
        viewOnceFlag: flagged,
        ephemeralWrapper: ephemeral,
        expirationSeconds: Number.isFinite(expiration) ? expiration : null,
        opened: 'unknown',
        expired: 'unknown',
        note: 'Payload tidak membuktikan sudah dibuka/kedaluwarsa; itu status klien penerima.',
    };
}

/**
 * @returns {{ok: boolean, checks: string[]}} Mock self-test result.
 */
export function viewOnceLifecycleMockSelfTest() {
    const checks = [];
    const wrapped = classifyViewOnceLifecycle({
        viewOnceMessageV2: { message: { imageMessage: { viewOnce: true } } },
    });
    checks.push(`wrapped=${wrapped.stage}/${wrapped.mediaKind}`);
    const plain = classifyViewOnceLifecycle({ conversation: 'halo' });
    checks.push(`plain=${plain.stage}`);
    const placeholder = classifyViewOnceLifecycle({ placeholderMessage: {} });
    checks.push(`placeholder=${placeholder.stage}`);
    const ephemeral = classifyViewOnceLifecycle({
        ephemeralMessage: {
            message: {
                viewOnceMessage: { message: { videoMessage: {} } },
            },
        },
    });
    checks.push(`ephemeral=${ephemeral.stage},eph=${ephemeral.ephemeralWrapper}`);
    const ok = wrapped.stage === 'wrapped-view-once'
        && plain.stage === 'not-view-once'
        && placeholder.stage === 'placeholder-awaiting-resend'
        && ephemeral.ephemeralWrapper === true;
    return { ok, checks };
}
