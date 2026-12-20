/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Bot secure-credential classifier, flag only. Baileys 7.2.4
 * checked first: it decodes interactive/native-flow proto
 * shapes but has no credential-request classifier. This module
 * flags shapes that ask for a password, PIN, OTP, or similar
 * secret; it never extracts values, never follows links, never
 * answers the flow, and never echoes a URL or field value.
 */

const SECRET_KEY_PATTERN =
    /(password|passwd|pin|otp|one[_-]?time|verification[_-]?code|secret|credential|token|passkey)/i;
const FLOW_KEYS = [
    'nativeFlowMessage',
    'interactiveMessage',
    'templateMessage',
    'buttonsMessage',
    'listMessage',
    'galaxyMessage',
];

function walk(value, depth, seen, visit) {
    if (!value || typeof value !== 'object' || depth > 12 || seen.has(value)) {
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
 * @returns {object} Flag verdict with key names only, no values.
 */
export function classifySecureCredential(message) {
    const flowShapes = new Set();
    const secretKeys = new Set();
    let urlCount = 0;
    walk(message, 0, new WeakSet(), (node) => {
        for (const [key, child] of Object.entries(node)) {
            if (FLOW_KEYS.includes(key) && child && typeof child === 'object') {
                flowShapes.add(key);
            }
            if (SECRET_KEY_PATTERN.test(key)) {
                secretKeys.add(key);
            }
            if (typeof child === 'string' && /^https?:\/\//i.test(child)) {
                urlCount += 1;
                if (SECRET_KEY_PATTERN.test(child.split('?')[0])) {
                    secretKeys.add('(url-path)');
                }
            }
            if (key === 'name' && typeof child === 'string'
                && SECRET_KEY_PATTERN.test(child)) {
                secretKeys.add(child.slice(0, 40));
            }
            if (/params/i.test(key) && typeof child === 'string'
                && SECRET_KEY_PATTERN.test(child)) {
                secretKeys.add('(flow-params)');
            }
        }
    });
    const flagged = secretKeys.size > 0;
    return {
        flagged,
        level: flagged && flowShapes.size
            ? 'credential-flow-shape'
            : flagged
                ? 'credential-keywords-only'
                : 'no-credential-shape',
        flowShapes: [...flowShapes].sort(),
        secretKeys: [...secretKeys].sort(),
        urlCount,
        action: 'flag-only: tidak ada nilai diambil, tautan dibuka, atau flow dijawab',
    };
}

/**
 * @returns {{ok: boolean, checks: string[]}} Mock self-test result.
 */
export function secureCredentialMockSelfTest() {
    const checks = [];
    const plain = classifySecureCredential({ conversation: 'halo' });
    checks.push(`plain=${plain.level}`);
    const flow = classifySecureCredential({
        interactiveMessage: {
            nativeFlowMessage: {
                buttons: [{
                    name: 'galaxy_message',
                    buttonParamsJson: '{"screen":"enter_otp"}',
                }],
            },
        },
    });
    checks.push(`flow=${flow.level},flagged=${flow.flagged}`);
    const secret = classifySecureCredential({
        interactiveMessage: { password: 'JANGAN-BOCOR', url: 'https://x.test/login?otp=1' },
    });
    const leaked = JSON.stringify(secret).includes('JANGAN-BOCOR')
        || JSON.stringify(secret).includes('x.test');
    checks.push(`secret=${secret.level},leaked=${leaked}`);
    const ok = !plain.flagged && flow.flagged && secret.flagged && !leaked;
    return { ok, checks };
}
