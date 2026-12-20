/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Order ephemeral-exemption classifier, mock/read-only.
 * Baileys 7.2.4 checked first: it carries orderMessage and
 * contextInfo.expiration proto fields but exposes no
 * exemption decision. This module only classifies whether a
 * payload looks like an order/commerce message sitting under
 * an ephemeral expiration; it never sends an order, never
 * changes a chat's ephemeral setting, and never claims the
 * server exempted anything.
 */

const ORDER_KEYS = [
    'orderMessage',
    'productMessage',
    'paymentInviteMessage',
    'requestPaymentMessage',
    'sendPaymentMessage',
];

function walk(value, depth, seen, visit) {
    if (!value || typeof value !== 'object' || depth > 10 || seen.has(value)) {
        return;
    }
    seen.add(value);
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
        return;
    }
    visit(value);
    for (const child of Object.values(value)) {
        walk(child, depth + 1, seen, visit);
    }
}

/**
 * @param {object} message - Decoded proto.IMessage-like object.
 * @returns {object} Exemption classification, mock verdict only.
 */
export function classifyOrderEphemeralExemption(message) {
    const orderShapes = new Set();
    let expiration = null;
    let ephemeralWrapper = false;
    walk(message, 0, new WeakSet(), (node) => {
        for (const key of ORDER_KEYS) {
            if (node[key] && typeof node[key] === 'object') {
                orderShapes.add(key);
            }
        }
        if (node.ephemeralMessage?.message) {
            ephemeralWrapper = true;
        }
        const value = node.contextInfo?.expiration ?? node.expiration;
        if (Number.isFinite(value) && value > 0) {
            expiration = value;
        }
    });
    const isOrder = orderShapes.size > 0;
    const underEphemeral = ephemeralWrapper || expiration !== null;
    return {
        isOrder,
        orderShapes: [...orderShapes].sort(),
        ephemeralWrapper,
        expirationSeconds: expiration,
        verdict: !isOrder
            ? 'not-order'
            : underEphemeral
                ? 'order-under-ephemeral-exemption-candidate'
                : 'order-no-ephemeral-context',
        mock: true,
        note: 'Klasifikasi mock saja; tidak ada order dikirim atau setting ephemeral diubah.',
    };
}

/**
 * @returns {{ok: boolean, checks: string[]}} Mock self-test result.
 */
export function orderEphemeralMockSelfTest() {
    const checks = [];
    const candidate = classifyOrderEphemeralExemption({
        ephemeralMessage: {
            message: {
                orderMessage: {
                    orderId: 'MOCK',
                    contextInfo: { expiration: 86400 },
                },
            },
        },
    });
    checks.push(`candidate=${candidate.verdict}`);
    const plainOrder = classifyOrderEphemeralExemption({
        orderMessage: { orderId: 'MOCK' },
    });
    checks.push(`plainOrder=${plainOrder.verdict}`);
    const chat = classifyOrderEphemeralExemption({
        ephemeralMessage: { message: { conversation: 'halo' } },
    });
    checks.push(`chat=${chat.verdict}`);
    const ok = candidate.verdict === 'order-under-ephemeral-exemption-candidate'
        && plainOrder.verdict === 'order-no-ephemeral-context'
        && chat.verdict === 'not-order';
    return { ok, checks };
}
