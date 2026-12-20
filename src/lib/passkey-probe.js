/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createHash } from 'node:crypto';
import { getBinaryNodeChild } from '@whiskeysockets/baileys';

/**
 * Passkey prologue MD probe, read-only. WA Web's
 * WASmaxMdGetPasskeyRequestOptionsRPC sends exactly one
 * stanza (WASmaxOutMdGetPasskeyRequestOptionsRequest plus
 * WASmaxOutMdBaseIQGetRequestMixin): iq type=get, to
 * s.whatsapp.net, xmlns md, with a single empty
 * passkey_request_options child. The success response
 * carries that same tag whose content is 1..4096 bytes
 * (WASmaxInMdPasskeyRequestOptionsMixin contentBytesRange).
 * Baileys 7.2.4 has no passkey code beyond a WAM constant,
 * so the stanza is built by hand in the verified shape.
 * The options payload itself is credential material for
 * the WebAuthn assertion WA Web would make next
 * (WAWebShortcakeLinkingPasskeyPrologue, then the
 * passkey_prologue set with credential_id,
 * webauthn_assertion, prologue_payload); this probe never
 * sends that set and reports only metadata of the reply:
 * size, fingerprint, JSON key names, and counts. No
 * challenge, credential id, or other value is shown,
 * logged, or stored.
 *
 * A passive observer also watches for the server-pushed
 * notification type=passkey_prologue_request from
 * s.whatsapp.net and records metadata only. Raw stanza
 * capture redacts passkey_request_options and
 * dbsc_registration content (tag, attr names, and lengths
 * only), including iq results, so a challenge never
 * persists in the store. No assertion, enrollment,
 * GetRef, DBSC registration, or ADV rotation is ever made.
 *
 * Enrollment is not proven for a companion: the wa-diff
 * WA Web modules contain no credentials.create flow. The
 * Shortcake prologue is an assertion (credentials.get)
 * with an already-enrolled credential, followed by GetRef
 * and initializeShortcakeLinking for a new companion, and
 * the prologue-request handler rotates the ADV secret.
 * Sending it from this already-paired bot would start a
 * new pairing, not enroll a passkey, so enrollment is
 * refused until a primary-device creation flow is proven.
 */

const QUERY_TIMEOUT_MS = 20000;
const MAX_OPTIONS_BYTES = 4096;

export const PASSKEY_AB_PROPS = [
    'companion_passkey_pairing_enabled',
    'companion_passkey_pairing_arm',
    'shortcake_companion_prologue__passkeys__enabled',
    'shortcake_companion_prologue__passkeys__handoff_enabled',
    'shortcake_companion_prologue__passkeys__request_options_ttl_seconds',
    'shortcake_companion_prologue__passkeys__assertion_timeout_seconds',
];

const USER_VERIFICATION_VALUES = new Set(['required', 'preferred', 'discouraged']);
const CREDENTIAL_TYPE_VALUES = new Set(['public-key']);
const TRANSPORT_VALUES = new Set(['usb', 'nfc', 'ble', 'internal', 'hybrid', 'smart-card']);

/**
 * Build the passkey_request_options iq in WA Web's shape.
 *
 * @param {string} id - Iq stanza id.
 * @returns {object} Binary node ready for suki.query.
 */
export function buildPasskeyProbeStanza(id) {
    return {
        tag: 'iq',
        attrs: {
            id,
            type: 'get',
            to: 's.whatsapp.net',
            xmlns: 'md',
        },
        content: [{
            tag: 'passkey_request_options',
            attrs: {},
        }],
    };
}

function contentBytes(node) {
    const content = node?.content;
    if (Buffer.isBuffer(content)) {
        return content;
    }
    if (content instanceof Uint8Array) {
        return Buffer.from(content);
    }
    if (typeof content === 'string') {
        return Buffer.from(content);
    }
    return undefined;
}

const SAFE_KEY_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
const MAX_REPORTED_KEYS = 32;

function safeKeyNames(object) {
    return Object.keys(object)
        .filter((name) => SAFE_KEY_NAME.test(name))
        .sort()
        .slice(0, MAX_REPORTED_KEYS);
}

function optionsMetadata(bytes) {
    const result = {
        jsonKeys: undefined,
        allowCredentialsCount: undefined,
        hasChallenge: undefined,
        timeoutMs: undefined,
        userVerification: undefined,
        credentialTypes: undefined,
        transports: undefined,
        extensionKeys: undefined,
        hasRpId: undefined,
    };
    if (bytes.length > MAX_OPTIONS_BYTES) {
        return result;
    }
    try {
        const parsed = JSON.parse(bytes.toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return result;
        }
        result.jsonKeys = safeKeyNames(parsed);
        result.hasChallenge = 'challenge' in parsed;
        result.hasRpId = typeof parsed.rpId === 'string' && parsed.rpId.length > 0;
        if (Number.isFinite(parsed.timeout) && parsed.timeout >= 0) {
            result.timeoutMs = parsed.timeout;
        }
        if (USER_VERIFICATION_VALUES.has(parsed.userVerification)) {
            result.userVerification = parsed.userVerification;
        }
        if (parsed.extensions && typeof parsed.extensions === 'object'
            && !Array.isArray(parsed.extensions)) {
            result.extensionKeys = safeKeyNames(parsed.extensions);
        }
        if (Array.isArray(parsed.allowCredentials)) {
            result.allowCredentialsCount = parsed.allowCredentials.length;
            const types = new Set();
            const transports = new Set();
            for (const credential of parsed.allowCredentials) {
                if (CREDENTIAL_TYPE_VALUES.has(credential?.type)) {
                    types.add(credential.type);
                }
                for (const transport of Array.isArray(credential?.transports)
                    ? credential.transports
                    : []) {
                    if (TRANSPORT_VALUES.has(transport)) {
                        transports.add(transport);
                    }
                }
            }
            result.credentialTypes = [...types].sort();
            result.transports = [...transports].sort();
        }
    } catch {
        result.jsonKeys = undefined;
    }
    return result;
}

/**
 * Metadata of a passkey_request_options iq reply. Values
 * inside the options payload are never returned, except
 * allowlisted WebAuthn enums, counts, key names, and the
 * numeric timeout; challenge, rpId, and credential ids
 * stay hidden.
 *
 * @param {object} node - Iq result node.
 * @returns {object} Verdict with metadata only.
 */
export function parsePasskeyProbeResponse(node) {
    const error = getBinaryNodeChild(node, 'error');
    if (error) {
        return {
            sent: true,
            ok: false,
            errorCode: Number(error.attrs?.code) || undefined,
            errorText: error.attrs?.text,
        };
    }
    const options = getBinaryNodeChild(node, 'passkey_request_options');
    if (!options) {
        return { sent: true, ok: false, errorText: 'passkey_request_options tidak ada di balasan' };
    }
    const bytes = contentBytes(options);
    if (!bytes?.length) {
        return { sent: true, ok: false, errorText: 'passkey_request_options kosong' };
    }
    return {
        sent: true,
        ok: true,
        optionsBytes: bytes.length,
        withinWaWebRange: bytes.length <= MAX_OPTIONS_BYTES,
        fingerprint: createHash('sha256').update(bytes).digest('hex').slice(0, 16),
        ...optionsMetadata(bytes),
    };
}

/**
 * Send the one read-only passkey_request_options iq.
 *
 * @param {object} suki - Baileys socket.
 * @returns {Promise<object>} Response metadata only.
 */
export async function probePasskeyOptions(suki) {
    const result = await suki.query(
        buildPasskeyProbeStanza(suki.generateMessageTag()),
        QUERY_TIMEOUT_MS,
    );
    return parsePasskeyProbeResponse(result);
}

const REDACTED_TAGS = new Set([
    'passkey_request_options',
    'dbsc_registration',
    'passkey_prologue',
    'credential_id',
    'webauthn_assertion',
    'prologue_payload',
    'pairing_handoff_proof',
]);
const SENSITIVE_ATTR = /challenge|credential|assertion|dbsc|passkey|webauthn|prologue/i;
const OBSERVATIONS_SETTING = 'passkey-prologue-observations';
const OBSERVATIONS_MAX = 50;

function storedBytesLength(content) {
    const bytes = contentBytes({ content });
    if (bytes) {
        return bytes.length;
    }
    if (content && typeof content === 'object' && typeof content.$bytes === 'string') {
        return Number(content.truncated) || Buffer.from(content.$bytes, 'base64').length;
    }
    if (Array.isArray(content)) {
        return content.reduce((sum, child) => sum + storedBytesLength(child?.content), 0);
    }
    return 0;
}

function redactNode(node) {
    if (!node || typeof node !== 'object' || Array.isArray(node)
        || node instanceof Uint8Array || typeof node.tag !== 'string') {
        return node;
    }
    if (REDACTED_TAGS.has(node.tag)) {
        return {
            tag: node.tag,
            attrs: {},
            content: {
                _redacted: true,
                _attrNames: Object.keys(node.attrs ?? {}).sort(),
                _contentBytes: storedBytesLength(node.content),
                _childTags: Array.isArray(node.content)
                    ? node.content.map((child) => child?.tag).filter(Boolean)
                    : [],
            },
        };
    }
    const attrs = {};
    for (const [name, value] of Object.entries(node.attrs ?? {})) {
        attrs[name] = SENSITIVE_ATTR.test(name) ? '[redacted]' : value;
    }
    return {
        ...node,
        attrs,
        content: Array.isArray(node.content)
            ? node.content.map((child) => redactNode(child))
            : node.content,
    };
}

/**
 * Deep-redact passkey material from a stanza before it is
 * stored: request options, DBSC registration, and every
 * prologue child (credential id, assertion, payload,
 * handoff proof) keep only tag, attr names, content
 * length, and child
 * tags; sensitive attr values anywhere are masked.
 *
 * @param {object} node - Raw stanza node.
 * @returns {object} Redacted clone; the input is untouched.
 */
export function redactPasskeyStanza(node) {
    return redactNode(node);
}

function findChild(node, tag) {
    if (!node || typeof node !== 'object') {
        return undefined;
    }
    if (node.tag === tag) {
        return node;
    }
    for (const child of Array.isArray(node.content) ? node.content : []) {
        const found = findChild(child, tag);
        if (found) {
            return found;
        }
    }
    return undefined;
}

/**
 * Metadata of a server-pushed passkey prologue request
 * notification. Payload values are parsed transiently for
 * key names and counts, then discarded.
 *
 * @param {object} node - Raw stanza node.
 * @returns {object | undefined} Metadata, or undefined when not a prologue request.
 */
export function parsePasskeyPrologueNotification(node) {
    if (node?.tag !== 'notification'
        || node.attrs?.type !== 'passkey_prologue_request'
        || node.attrs?.from !== 's.whatsapp.net') {
        return undefined;
    }
    const options = findChild(node, 'passkey_request_options');
    const dbsc = findChild(node, 'dbsc_registration');
    const bytes = options ? contentBytes(options) : undefined;
    return {
        at: Date.now(),
        hasOptions: Boolean(options),
        optionsBytes: bytes?.length ?? 0,
        ...(bytes?.length ? optionsMetadata(bytes) : {}),
        dbscBytes: dbsc ? storedBytesLength(dbsc.content) : 0,
        childTags: Array.isArray(node.content)
            ? node.content.map((child) => child?.tag).filter(Boolean)
            : [],
    };
}

function readObservations(store) {
    try {
        const parsed = JSON.parse(store?.getSetting?.(OBSERVATIONS_SETTING) ?? '[]');
        return Array.isArray(parsed) ? parsed.filter((entry) => entry && typeof entry === 'object') : [];
    } catch {
        return [];
    }
}

/**
 * Record one prologue-request observation, metadata only.
 *
 * @param {object} store - Bot store facade.
 * @param {object} node - Raw stanza node.
 * @returns {boolean} True when the stanza was a prologue request and was recorded.
 */
export function recordPasskeyPrologueObservation(store, node) {
    const observation = parsePasskeyPrologueNotification(node);
    if (!observation) {
        return false;
    }
    try {
        store?.setSetting?.(
            OBSERVATIONS_SETTING,
            JSON.stringify([...readObservations(store), observation].slice(-OBSERVATIONS_MAX)),
        );
        return true;
    } catch {
        return false;
    }
}

/**
 * Newest-first recorded prologue-request observations.
 *
 * @param {object} store - Bot store facade.
 * @param {number} [limit] - Maximum entries to return.
 * @returns {object[]} Observations, newest first.
 */
export function listPasskeyPrologueObservations(store, limit = 10) {
    return readObservations(store).slice(-Math.max(1, limit)).reverse();
}

/**
 * Enrollment verdict for this already-paired companion.
 * Always a refusal: no creation flow is proven in wa-diff
 * or Baileys, and the prologue set pairs a new companion
 * instead of enrolling a credential.
 *
 * @returns {object} Refusal verdict with reasons.
 */
export function classifyPasskeyEnrollment() {
    return {
        enrollmentProven: false,
        action: 'refuse',
        sendsIq: false,
        reasons: [
            'wa-diff WA Web tidak punya alur credentials.create; yang ada assertion credentials.get untuk pairing companion baru (Shortcake prologue)',
            'passkey_prologue set didahului GetRef + initializeShortcakeLinking dan handler notifikasinya merotasi ADV secret, jadi mengirimnya dari bot yang sudah terpasang memulai pairing baru, bukan enrollment',
            'bot companion tidak punya authenticator WebAuthn/origin rpId, dan gerbang AB companion_passkey_pairing/shortcake prologue belum terbukti aktif untuk akun ini',
            'enrollment passkey dilakukan di perangkat utama; dari bot hanya probe read-only dan observasi pasif yang aman',
        ],
    };
}

/**
 * Local mock only: synthetic options JSON through the
 * metadata parser, stanza builder shape, notification
 * observer, and redactor. No iq is sent and no assertion
 * or enrollment is made.
 *
 * @returns {object} Check verdicts, no credential material.
 */
export function passkeyMockSelfTest() {
    const synthetic = Buffer.from(JSON.stringify({
        challenge: 'mock-challenge-value',
        rpId: 'mock.example',
        timeout: 60000,
        userVerification: 'preferred',
        allowCredentials: [{
            type: 'public-key',
            id: 'mock-credential-id',
            transports: ['internal', 'hybrid', 'bukan-transport'],
        }],
        extensions: { mockExtension: true },
    }), 'utf8');
    const parsed = parsePasskeyProbeResponse({
        tag: 'iq',
        attrs: {},
        content: [{ tag: 'passkey_request_options', attrs: {}, content: synthetic }],
    });
    const serialized = JSON.stringify(parsed);
    const stanza = buildPasskeyProbeStanza('mock-id');
    const notification = parsePasskeyPrologueNotification({
        tag: 'notification',
        attrs: { type: 'passkey_prologue_request', from: 's.whatsapp.net' },
        content: [{ tag: 'passkey_request_options', attrs: {}, content: synthetic }],
    });
    const redacted = redactPasskeyStanza({
        tag: 'iq',
        attrs: { webauthn_assertion: 'mock-secret', prologue_payload: 'mock-secret' },
        content: [{ tag: 'passkey_request_options', attrs: {}, content: synthetic }],
    });
    const redactedText = JSON.stringify(redacted);
    const prologueRedacted = JSON.stringify(redactPasskeyStanza({
        tag: 'iq',
        attrs: { type: 'set', xmlns: 'md' },
        content: [{
            tag: 'passkey_prologue',
            attrs: {},
            content: [
                { tag: 'credential_id', attrs: {}, content: Buffer.from('mock-credential-id') },
                { tag: 'webauthn_assertion', attrs: {}, content: Buffer.from('mock-assertion') },
                { tag: 'prologue_payload', attrs: {}, content: Buffer.from('mock-payload') },
                { tag: 'pairing_handoff_proof', attrs: {}, content: Buffer.from('mock-proof') },
            ],
        }],
    }));
    const oversized = parsePasskeyProbeResponse({
        tag: 'iq',
        attrs: {},
        content: [{
            tag: 'passkey_request_options',
            attrs: {},
            content: Buffer.from(JSON.stringify({
                challenge: 'mock-challenge-value',
                padding: 'x'.repeat(MAX_OPTIONS_BYTES),
            })),
        }],
    });
    const enrollment = classifyPasskeyEnrollment();
    return {
        stanzaShapeOk: stanza.attrs.xmlns === 'md'
            && stanza.attrs.type === 'get'
            && stanza.content[0]?.tag === 'passkey_request_options',
        metadataOk: parsed.ok === true
            && parsed.hasChallenge === true
            && parsed.hasRpId === true
            && parsed.timeoutMs === 60000
            && parsed.userVerification === 'preferred'
            && parsed.allowCredentialsCount === 1
            && parsed.transports?.join(',') === 'hybrid,internal',
        noCredentialValues: !serialized.includes('mock-challenge-value')
            && !serialized.includes('mock-credential-id')
            && !serialized.includes('mock.example'),
        notificationObserved: notification?.allowCredentialsCount === 1,
        redactionOk: !redactedText.includes('mock-secret')
            && !redactedText.includes('mock-challenge-value'),
        prologueRedactionOk: !prologueRedacted.includes('mock-credential-id')
            && !prologueRedacted.includes('mock-assertion')
            && !prologueRedacted.includes('mock-payload')
            && !prologueRedacted.includes('mock-proof'),
        oversizedNotParsed: oversized.ok === true
            && oversized.withinWaWebRange === false
            && oversized.jsonKeys === undefined,
        enrollmentRefused: enrollment.enrollmentProven === false
            && enrollment.action === 'refuse'
            && enrollment.sendsIq === false,
    };
}
