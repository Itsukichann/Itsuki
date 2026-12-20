/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { X509Certificate, timingSafeEqual, verify as cryptoVerify } from 'node:crypto';
import { mexErrorSummary } from './mex-phone-tc.js';

/**
 * Meta AI bot signature verification, observe-only. Baileys
 * 7.2.4 carries the proto fields (messageContextInfo.botMetadata
 * .verificationMetadata proofs, richResponseMessage.contextInfo
 * .forwardedAiBotMessageInfo, richResponseMessage.unifiedResponse
 * .data) but has no verifier, so this follows WA Web's
 * WAWebBotSignatureVerificationUtils exactly: pick the WA_BOT_MSG
 * (1) or WA_TEE_BOT_MSG (2) proof, require version 1, validate
 * the certificate chain up to the pinned Meta WA Feature Root CA
 * (WAWebFeaturePkiRootCertificate, version 2025-10), then check
 * the EdDSA signature over utf8("1") || utf8(botFbid) ||
 * unifiedResponse.data. The bot FBID is matched against
 * botGroupMetadata.participantsMetadata when present, never
 * guessed among several participants. Revocation follows
 * WAWebBotCertificateRevocationService: one CRL is fetched
 * over MEX (WAWebMexFetchBotCertificateRevocationList,
 * crl_name hardcoded "whatsapp_simple_signal", query id
 * 35807917542188393 in its .graphql module) and
 * WAWebBotSignatureCertificateManager checks every chain
 * position except the root against that single serial set,
 * cached until nextUpdate. No second CRL name is proven in
 * wa-diff, so none is queried. The
 * verdict separates valid, invalid, and indeterminate: a
 * missing or stale CRL is never reported as a clean pass,
 * and nothing is blocked either way.
 */

const ROOT_CERTIFICATE_PEM = `-----BEGIN CERTIFICATE-----
MIIC7TCCApOgAwIBAgIUAtu5QuxmVhfGT8LPkjfm40mSl0AwCgYIKoZIzj0EAwIw
dzEgMB4GA1UEAwwXTWV0YSBXQSBGZWF0dXJlIFJvb3QgQ0ExCzAJBgNVBAYTAlVT
MRMwEQYDVQQIDApDYWxpZm9ybmlhMRMwEQYDVQQHDApNZW5sbyBQYXJrMRwwGgYD
VQQKDBNNZXRhIFBsYXRmb3JtcyBJbmMuMCAXDTI1MDkwNDE3MzEyNFoYDzIwNjUw
OTA0MTczMTI0WjB3MSAwHgYDVQQDDBdNZXRhIFdBIEZlYXR1cmUgUm9vdCBDQTEL
MAkGA1UEBhMCVVMxEzARBgNVBAgMCkNhbGlmb3JuaWExEzARBgNVBAcMCk1lbmxv
IFBhcmsxHDAaBgNVBAoME01ldGEgUGxhdGZvcm1zIEluYy4wWTATBgcqhkjOPQIB
BggqhkjOPQMBBwNCAAT60blw90ebreMkw8+Wpcs0ETAkr1VQjoZoyi7PSSQbsoiP
qYRnzfRrR+xiahaXbYU83qXiTHjVUiOU9wDxI83qo4H6MIH3MA8GA1UdEwEB/wQF
MAMBAf8wHQYDVR0OBBYEFNO7KMTVSYUxkL6VS3LyWJw7m76zMIG0BgNVHSMEgaww
gamAFNO7KMTVSYUxkL6VS3LyWJw7m76zoXukeTB3MSAwHgYDVQQDDBdNZXRhIFdB
IEZlYXR1cmUgUm9vdCBDQTELMAkGA1UEBhMCVVMxEzARBgNVBAgMCkNhbGlmb3Ju
aWExEzARBgNVBAcMCk1lbmxvIFBhcmsxHDAaBgNVBAoME01ldGEgUGxhdGZvcm1z
IEluYy6CFALbuULsZlYXxk/Cz5I35uNJkpdAMA4GA1UdDwEB/wQEAwIBhjAKBggq
hkjOPQQDAgNIADBFAiAINhjk9DbP416vx/WjqdUfexgic08aQsxnpDDsNE5M0gIh
ANorq7KwCQVMtS2or5uKJAQsx1FxCHyDafq2GCk9t0AN
-----END CERTIFICATE-----`;

export const BOT_SIGNATURE_ROOT_VERSION = '2025-10';
export const BOT_SIGNATURE_ROOT_FINGERPRINT256 =
    '0C:D2:CB:26:AC:C5:63:7A:E6:D6:CB:61:AA:EE:29:AA:96:0C:73:92:86:F2:F0:8F:A2:B7:7A:1D:0B:DF:49:2F';
export const CRL_QUERY_ID = '35807917542188393';
export const CRL_NAME = 'whatsapp_simple_signal';
export const CRL_NAMES = [CRL_NAME];

const MAX_CHAIN_LENGTH = 10;
const crlCache = new Map();

const USE_CASE_NAMES = {
    0: 'UNSPECIFIED',
    1: 'WA_BOT_MSG',
    2: 'WA_TEE_BOT_MSG',
    3: 'P2P_PILLS',
    4: 'WA_WAFFLE',
    5: 'WA_FEATURE_PKI',
};

const USE_CASE_VALUES = Object.fromEntries(
    Object.entries(USE_CASE_NAMES).map(([value, name]) => [name, Number(value)]),
);

/**
 * Proto enums revive from the store in more than one shape:
 * numeric, numeric string, enum name, or a Long-like object.
 * The summary printed WA_BOT_MSG while a strict === 1 lookup
 * missed the same proof, so every comparison normalizes here.
 *
 * @param {unknown} value - Raw useCase field.
 * @returns {number|undefined} Numeric use case.
 */
function normalizeUseCase(value) {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    if (typeof value === 'string') {
        if (value in USE_CASE_VALUES) {
            return USE_CASE_VALUES[value];
        }
        const numeric = Number(value);
        return Number.isFinite(numeric) && value.trim() !== '' ? numeric : undefined;
    }
    if (value && typeof value === 'object') {
        if (typeof value.toNumber === 'function') {
            return value.toNumber();
        }
        if (Number.isFinite(value.low)) {
            return value.low;
        }
    }
    return undefined;
}

/**
 * @param {unknown} value - Raw version field.
 * @returns {number|undefined} Numeric version.
 */
function normalizeVersion(value) {
    const numeric = typeof value === 'string' ? Number(value) : value;
    return typeof numeric === 'number' && Number.isFinite(numeric) ? numeric : undefined;
}

function bytesFrom(value) {
    if (Buffer.isBuffer(value)) {
        return value;
    }
    if (value instanceof Uint8Array) {
        return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    }
    if (value instanceof ArrayBuffer) {
        return Buffer.from(value);
    }
    if (Array.isArray(value)
        && value.every((entry) => Number.isInteger(entry) && entry >= 0 && entry <= 255)) {
        return Buffer.from(value);
    }
    if (typeof value === 'string' && value) {
        return Buffer.from(value, 'base64');
    }
    if (value && typeof value === 'object' && value.type === 'Buffer'
        && Array.isArray(value.data)) {
        return Buffer.from(value.data);
    }
    return undefined;
}

function normalizeSerial(hex) {
    let normalized = String(hex ?? '').toLowerCase().replace(/[^0-9a-f]/g, '');
    while (normalized.length > 2 && normalized.startsWith('00')) {
        normalized = normalized.slice(2);
    }
    return normalized;
}

/**
 * Collect the signature inputs from a decoded message payload,
 * wherever the proto nesting put them.
 *
 * @param {object} message - Decoded proto.IMessage-like object.
 * @returns {object} Forwarded info, proofs, and unified data found.
 */
export function extractBotSignatureInput(message) {
    const found = {
        botJid: undefined,
        botName: undefined,
        creatorName: undefined,
        isForwarded: false,
        proofs: [],
        participantBotFbids: [],
        unifiedData: undefined,
        hasGzipDataOnly: false,
    };
    const seen = new WeakSet();
    const walk = (value, depth) => {
        if (!value || typeof value !== 'object' || depth > 10 || seen.has(value)) {
            return;
        }
        seen.add(value);
        if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
            return;
        }
        const forwarded = value.forwardedAiBotMessageInfo;
        if (forwarded && typeof forwarded === 'object' && forwarded.botJid) {
            found.botJid ??= forwarded.botJid;
            found.botName ??= forwarded.botName ?? undefined;
            found.creatorName ??= forwarded.creatorName ?? undefined;
        }
        if (value.isForwarded === true && forwarded) {
            found.isForwarded = true;
        }
        const proofs = value.verificationMetadata?.proofs;
        if (Array.isArray(proofs) && proofs.length > 0 && found.proofs.length === 0) {
            found.proofs = proofs;
        }
        const participants = value.botGroupMetadata?.participantsMetadata;
        if (Array.isArray(participants) && found.participantBotFbids.length === 0) {
            found.participantBotFbids = participants
                .map((entry) => entry?.botFbid ?? entry?.fbid)
                .filter((entry) => entry != null && String(entry) !== '')
                .map(String);
        }
        const unified = value.richResponseMessage?.unifiedResponse
            ?? value.unifiedResponse;
        if (unified && typeof unified === 'object') {
            const data = bytesFrom(unified.data);
            if (data?.length) {
                found.unifiedData ??= data;
            } else if (bytesFrom(unified.gzipData)?.length) {
                found.hasGzipDataOnly = true;
            }
        }
        for (const child of Object.values(value)) {
            walk(child, depth + 1);
        }
    };
    walk(message, 0);
    return found;
}

/**
 * Match botJid against participantsMetadata botFbids. A single
 * participant is unambiguous; several without a match are not
 * guessed, because the FBID is part of the signed payload.
 *
 * @param {object} input - Output of extractBotSignatureInput.
 * @returns {object} Resolved botFbid or a problem note.
 */
export function resolveBotFbid(input) {
    const jidId = String(input?.botJid ?? '').split('@')[0].split(':')[0];
    const participants = input?.participantBotFbids ?? [];
    if (participants.length > 0) {
        if (jidId && participants.includes(jidId)) {
            return { botFbid: jidId, source: 'participantsMetadata cocok dengan botJid' };
        }
        if (participants.length === 1) {
            return { botFbid: participants[0], source: 'satu-satunya participantsMetadata' };
        }
        return {
            botFbid: undefined,
            problem: `botJid tidak cocok dengan ${participants.length} participantsMetadata, FBID tidak ditebak`,
        };
    }
    if (jidId) {
        return { botFbid: jidId, source: 'user part botJid' };
    }
    return { botFbid: undefined, problem: 'botJid dan participantsMetadata tidak ada, payload tidak bisa disusun' };
}

function certMetadata(cert, position) {
    return {
        position,
        subject: cert.subject.replace(/\n/g, ', '),
        issuer: cert.issuer.replace(/\n/g, ', '),
        serial: normalizeSerial(cert.serialNumber),
        validFrom: cert.validFrom,
        validTo: cert.validTo,
        fingerprint256: cert.fingerprint256,
        keyType: cert.publicKey?.asymmetricKeyType,
    };
}

/**
 * Verify one proof against the pinned root. The root parameter
 * exists for the offline mock; production always uses the pin.
 *
 * @param {object} proof - BotSignatureVerificationUseCaseProof.
 * @param {object} options - Verification inputs.
 * @param {string} options.botFbid - Bot user part from botJid.
 * @param {Buffer} options.unifiedData - unifiedResponse.data bytes.
 * @param {object} [options.crlByName] - CRL state per CRL name.
 * @param {Set<string>} [options.crlSerials] - Legacy single-CRL serials.
 * @param {Date} [options.now] - Validity check time.
 * @param {string} [options.rootPem] - Root override for tests.
 * @returns {object} Verdict with per-certificate metadata.
 */
export function verifyBotSignatureProof(proof, options) {
    const now = options.now ?? new Date();
    const result = {
        useCase: normalizeUseCase(proof?.useCase),
        useCaseName: USE_CASE_NAMES[normalizeUseCase(proof?.useCase)] ?? String(proof?.useCase),
        version: normalizeVersion(proof?.version),
        chainLength: Array.isArray(proof?.certificateChain)
            ? proof.certificateChain.length
            : 0,
        certificates: [],
        chainOk: false,
        signatureOk: false,
        revocation: 'unknown',
        revocationChecks: [],
        problems: [],
    };
    if (normalizeVersion(proof?.version) !== 1) {
        result.problems.push(`versi proof ${proof?.version ?? 'tidak ada'}, yang didukung hanya 1`);
        return result;
    }
    const signature = bytesFrom(proof.signature);
    if (!signature?.length) {
        result.problems.push('proof tidak membawa signature');
        return result;
    }
    if (signature.length !== 64) {
        result.problems.push(`signature ${signature.length} byte, Ed25519 harus 64 byte`);
        return result;
    }
    if (!result.chainLength) {
        result.problems.push('certificate chain kosong');
        return result;
    }
    if (result.chainLength > MAX_CHAIN_LENGTH) {
        result.problems.push(`certificate chain ${result.chainLength} sertifikat, batas ${MAX_CHAIN_LENGTH}`);
        return result;
    }
    let certs;
    let root;
    try {
        certs = proof.certificateChain.map((der) => new X509Certificate(bytesFrom(der)));
        root = new X509Certificate(options.rootPem ?? ROOT_CERTIFICATE_PEM);
    } catch (error) {
        result.problems.push(`sertifikat tidak bisa di-parse: ${error?.message ?? error}`);
        return result;
    }
    result.certificates = certs.map((cert, index) => certMetadata(cert, index));
    result.root = certMetadata(root, certs.length);
    if (!options.rootPem
        && root.fingerprint256 !== BOT_SIGNATURE_ROOT_FINGERPRINT256) {
        result.problems.push('fingerprint root terpaku tidak cocok dengan pin 2025-10');
        return result;
    }
    const chain = [...certs, root];
    let chainOk = true;
    for (let index = 0; index < chain.length; index += 1) {
        const cert = chain[index];
        if (now < new Date(cert.validFrom) || now > new Date(cert.validTo)) {
            chainOk = false;
            result.problems.push(`sertifikat posisi ${index} di luar masa berlaku (${cert.validFrom} s.d. ${cert.validTo})`);
        }
        if (index < chain.length - 1) {
            const issuer = chain[index + 1];
            let issued = false;
            try {
                issued = cert.checkIssued(issuer) && cert.verify(issuer.publicKey);
            } catch {
                issued = false;
            }
            if (!issued) {
                chainOk = false;
                result.problems.push(`tanda tangan sertifikat posisi ${index} tidak cocok dengan issuer posisi ${index + 1}`);
            }
        }
    }
    result.chainOk = chainOk;
    result.revocationChecks = result.certificates.map((cert) => {
        const crlName = CRL_NAME;
        const state = options.crlByName?.[crlName]
            ?? (options.crlSerials ? { serials: options.crlSerials } : undefined);
        let status = 'unavailable';
        if (state?.serials) {
            status = state.nextUpdateMs && now.getTime() > state.nextUpdateMs
                ? 'stale'
                : state.serials.has(cert.serial) ? 'revoked' : 'valid';
        }
        return { position: cert.position, crlName, status, error: state?.error };
    });
    const statuses = result.revocationChecks.map((check) => check.status);
    result.revocation = statuses.includes('revoked')
        ? 'revoked'
        : statuses.includes('unavailable')
            ? 'unavailable'
            : statuses.includes('stale') ? 'stale' : 'valid';
    if (result.revocation === 'revoked') {
        const revoked = result.revocationChecks
            .filter((check) => check.status === 'revoked');
        result.problems.push(`sertifikat posisi ${revoked.map((check) => check.position).join(', ')} ada di CRL (dicabut)`);
    }
    const leaf = certs[0];
    if (leaf.publicKey?.asymmetricKeyType !== 'ed25519') {
        result.problems.push(`kunci leaf bukan Ed25519 (${leaf.publicKey?.asymmetricKeyType ?? 'tidak diketahui'})`);
        return result;
    }
    const payload = Buffer.concat([
        Buffer.from('1'),
        Buffer.from(String(options.botFbid ?? '')),
        options.unifiedData,
    ]);
    try {
        result.signatureOk = cryptoVerify(null, payload, leaf.publicKey, signature);
    } catch (error) {
        result.problems.push(`verifikasi EdDSA error: ${error?.message ?? error}`);
    }
    if (!result.signatureOk && result.problems.length === 0) {
        result.problems.push('signature EdDSA tidak cocok dengan payload');
    }
    return result;
}

/**
 * Verify the WA_BOT_MSG / WA_TEE_BOT_MSG proof of a message.
 *
 * @param {object} input - Output of extractBotSignatureInput.
 * @param {object} [options] - Passed to verifyBotSignatureProof.
 * @returns {object} Overall verdict plus every proof's summary.
 */
export function verifyBotSignature(input, options = {}) {
    const proofs = Array.isArray(input?.proofs) ? input.proofs : [];
    const summary = proofs.map((proof) => ({
        useCaseName: USE_CASE_NAMES[normalizeUseCase(proof?.useCase)] ?? String(proof?.useCase),
        version: normalizeVersion(proof?.version),
        chainLength: Array.isArray(proof?.certificateChain)
            ? proof.certificateChain.length
            : 0,
        signatureBytes: bytesFrom(proof?.signature)?.length ?? 0,
    }));
    const proof = proofs.find((entry) => [1, 2].includes(normalizeUseCase(entry?.useCase)));
    if (!proof) {
        return { ok: false, result: 'indeterminate', summary, problems: ['tidak ada proof WA_BOT_MSG atau WA_TEE_BOT_MSG'] };
    }
    if (!input.unifiedData?.length) {
        return {
            ok: false,
            result: 'indeterminate',
            summary,
            problems: [input.hasGzipDataOnly
                ? 'unifiedResponse hanya membawa gzipData; WA Web memverifikasi atas data mentah, jadi tidak bisa dicek'
                : 'unifiedResponse.data tidak ada di pesan ini'],
        };
    }
    const resolved = resolveBotFbid(input);
    if (!resolved.botFbid) {
        return {
            ok: false,
            result: 'indeterminate',
            summary,
            problems: [resolved.problem],
        };
    }
    const verdict = verifyBotSignatureProof(proof, {
        ...options,
        botFbid: resolved.botFbid,
        unifiedData: input.unifiedData,
    });
    const cryptoOk = verdict.chainOk && verdict.signatureOk;
    const result = !cryptoOk || verdict.revocation === 'revoked'
        ? 'invalid'
        : verdict.revocation === 'valid' ? 'valid' : 'indeterminate';
    return {
        ...verdict,
        summary,
        botFbid: resolved.botFbid,
        botFbidSource: resolved.source,
        unifiedBytes: input.unifiedData.length,
        payloadBytes: 1 + Buffer.byteLength(resolved.botFbid) + input.unifiedData.length,
        cryptoOk,
        result,
        ok: result === 'valid',
    };
}

function readDerLength(buffer, offset) {
    const first = buffer[offset];
    if (first < 0x80) {
        return { length: first, next: offset + 1 };
    }
    const count = first & 0x7f;
    if (count === 0 || count > 4 || offset + 1 + count > buffer.length) {
        throw new Error('panjang DER tidak valid');
    }
    let length = 0;
    for (let index = 0; index < count; index += 1) {
        length = length * 256 + buffer[offset + 1 + index];
    }
    return { length, next: offset + 1 + count };
}

function readDerNode(buffer, offset) {
    if (offset >= buffer.length) {
        throw new Error('DER terpotong');
    }
    const tag = buffer[offset];
    const { length, next } = readDerLength(buffer, offset + 1);
    const end = next + length;
    if (end > buffer.length) {
        throw new Error('DER terpotong');
    }
    return { tag, start: next, end, next: end };
}

function derChildren(buffer, node) {
    const children = [];
    let offset = node.start;
    while (offset < node.end) {
        const child = readDerNode(buffer, offset);
        children.push(child);
        offset = child.next;
    }
    return children;
}

function parseDerTime(buffer, node) {
    const text = buffer.subarray(node.start, node.end).toString('ascii');
    const match = node.tag === 0x17
        ? text.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/)
        : text.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/);
    if (!match) {
        return undefined;
    }
    const parts = match.slice(1).map(Number);
    const year = node.tag === 0x17
        ? (parts[0] >= 50 ? 1900 + parts[0] : 2000 + parts[0])
        : parts[0];
    return Date.UTC(year, parts[1] - 1, parts[2], parts[3], parts[4], parts[5]);
}

/**
 * Revoked serial numbers from a DER CRL, the same extraction
 * WAWebCertificateUtils.parseCrlSerialNumbers does with pkijs:
 * CertificateList > tbsCertList > revokedCertificates, each
 * entry's first field is the userCertificate serial INTEGER.
 *
 * @param {Buffer} der - CRL DER bytes.
 * @returns {object} Serials plus thisUpdate/nextUpdate in ms.
 */
export function parseCrl(der) {
    const serials = new Set();
    const outer = readDerNode(der, 0);
    if (outer.tag !== 0x30) {
        throw new Error('CRL bukan SEQUENCE');
    }
    const [tbs] = derChildren(der, outer);
    if (!tbs || tbs.tag !== 0x30) {
        throw new Error('tbsCertList tidak ada');
    }
    const times = derChildren(der, tbs)
        .filter((child) => child.tag === 0x17 || child.tag === 0x18)
        .map((child) => parseDerTime(der, child));
    for (const child of derChildren(der, tbs)) {
        if (child.tag !== 0x30) {
            continue;
        }
        const entries = derChildren(der, child);
        const looksRevoked = entries.length > 0 && entries.every((entry) => {
            if (entry.tag !== 0x30) {
                return false;
            }
            const fields = derChildren(der, entry);
            return fields[0]?.tag === 0x02
                && (fields[1]?.tag === 0x17 || fields[1]?.tag === 0x18);
        });
        if (!looksRevoked) {
            continue;
        }
        for (const entry of entries) {
            const [serialNode] = derChildren(der, entry);
            serials.add(normalizeSerial(
                der.subarray(serialNode.start, serialNode.end).toString('hex'),
            ));
        }
    }
    return { serials, thisUpdateMs: times[0], nextUpdateMs: times[1] };
}

/**
 * @param {Buffer} der - CRL DER bytes.
 * @returns {Set<string>} Normalized revoked serials.
 */
export function parseCrlSerialNumbers(der) {
    return parseCrl(der).serials;
}

function crlBytesFrom(value) {
    if (typeof value !== 'string' || !value) {
        return undefined;
    }
    const text = value.startsWith('-----BEGIN')
        ? value
        : Buffer.from(value, 'base64').toString('latin1');
    if (text.startsWith('-----BEGIN')) {
        const body = text
            .replace(/-----BEGIN[^-]*-----/g, '')
            .replace(/-----END[^-]*-----/g, '')
            .replace(/\s/g, '');
        return Buffer.from(body, 'base64');
    }
    return Buffer.from(text, 'latin1');
}

/**
 * Fetch the bot certificate CRL over MEX, WA Web's shape:
 * variables { crl_name }, reply data.xwa2_fetch_feature_pki_crl
 * { crl, next_update }. WA Web's transport
 * (WAWebMexRelayEnvironment.fetchFunc) only ever JSON.parse-s
 * the result and wa-diff carries no argo codec, so a non-JSON
 * reply here is server-side argo encoding for this companion
 * identity; it is reported with byte length and head hex
 * metadata only, never guessed, and the verdict stays
 * indeterminate. A JSON errors array is surfaced by
 * error_code/message summary instead of a bare missing field.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} [crlName] - CRL to fetch.
 * @returns {Promise<object>} Serials plus nextUpdate, or an error note.
 */
export async function fetchBotCrl(suki, crlName = CRL_NAME) {
    const cached = crlCache.get(crlName);
    if (cached?.serials && cached.nextUpdateMs > Date.now()) {
        return cached;
    }
    const result = await suki.query({
        tag: 'iq',
        attrs: {
            id: suki.generateMessageTag(),
            type: 'get',
            to: '@s.whatsapp.net',
            xmlns: 'w:mex',
        },
        content: [{
            tag: 'query',
            attrs: { query_id: CRL_QUERY_ID },
            content: Buffer.from(JSON.stringify({
                variables: { crl_name: crlName },
            })),
        }],
    });
    const node = (result?.content ?? []).find((child) => child?.tag === 'result');
    const bytes = node?.content instanceof Uint8Array
        ? Buffer.from(node.content)
        : Buffer.from(typeof node?.content === 'string' ? node.content : '');
    let parsed;
    try {
        parsed = JSON.parse(bytes.toString('utf8'));
    } catch {
        return {
            crlName,
            serials: undefined,
            replyBytes: bytes.length,
            replyHeadHex: bytes.subarray(0, 16).toString('hex'),
            error: `balasan MEX CRL bukan JSON (${bytes.length} byte, awal ${bytes.subarray(0, 16).toString('hex')}; kemungkinan argo-encoded untuk identitas companion ini), serial dicabut tidak terbaca`,
        };
    }
    const field = parsed?.data?.xwa2_fetch_feature_pki_crl
        ?? parsed?.xwa2_fetch_feature_pki_crl;
    if (!field?.crl) {
        return {
            crlName,
            serials: undefined,
            error: mexErrorSummary(parsed?.errors)
                ?? 'balasan MEX CRL tidak membawa field crl',
        };
    }
    const der = crlBytesFrom(field.crl);
    if (!der?.length) {
        return { serials: undefined, error: 'field crl kosong setelah decode' };
    }
    const nextUpdate = Number.parseInt(field.next_update, 10);
    const parsedCrl = parseCrl(der);
    const state = {
        crlName,
        serials: parsedCrl.serials,
        thisUpdateMs: parsedCrl.thisUpdateMs,
        nextUpdateMs: Number.isFinite(nextUpdate)
            ? nextUpdate * 1000
            : parsedCrl.nextUpdateMs,
    };
    crlCache.set(crlName, state);
    return state;
}

/**
 * Fetch the bot CRL state keyed by CRL name (the single
 * WA Web CRL; kept keyed for the .botsig/.botcrl callers).
 *
 * @param {object} suki - Baileys socket.
 * @returns {Promise<object>} CRL state keyed by CRL name.
 */
export async function fetchBotCrls(suki) {
    const entries = await Promise.all(CRL_NAMES.map(async (crlName) => {
        try {
            return [crlName, await fetchBotCrl(suki, crlName)];
        } catch (error) {
            return [crlName, {
                crlName,
                serials: undefined,
                error: error?.message ?? String(error),
            }];
        }
    }));
    return Object.fromEntries(entries);
}

/**
 * Decide whether an edit may inherit the original message's
 * bot signature proof. The proof signs unifiedResponse.data,
 * so it carries over only when the edited data is
 * byte-identical to the original and the bot identity is the
 * same or absent on the edit; any byte difference means the
 * old proof says nothing about the new content and must not
 * be reused, however similar the text looks.
 *
 * @param {object} original - extractBotSignatureInput of the original.
 * @param {object} edited - extractBotSignatureInput of the edit.
 * @returns {{carried: boolean, reason: string}} Carry decision.
 */
export function assessBotSignatureEditCarry(original, edited) {
    if (!original?.proofs?.length) {
        return { carried: false, reason: 'pesan asli tidak membawa proof' };
    }
    if (edited?.proofs?.length) {
        return { carried: false, reason: 'edit sudah membawa proof sendiri, verifikasi proof itu' };
    }
    if (!original.unifiedData?.length || !edited?.unifiedData?.length) {
        return { carried: false, reason: 'unifiedResponse.data tidak ada di pesan asli atau edit' };
    }
    if (original.unifiedData.length !== edited.unifiedData.length
        || !timingSafeEqual(original.unifiedData, edited.unifiedData)) {
        return { carried: false, reason: 'unifiedResponse.data edit berbeda byte dari aslinya, proof lama tidak berlaku' };
    }
    if (original.botJid && edited.botJid && original.botJid !== edited.botJid) {
        return { carried: false, reason: 'botJid edit berbeda dari pesan asli' };
    }
    return { carried: true, reason: 'unifiedResponse.data byte-identical, proof asli tetap menandatangani isi yang sama' };
}

function cloneProof(proof) {
    return {
        ...proof,
        signature: bytesFrom(proof.signature)
            ? Buffer.from(bytesFrom(proof.signature))
            : proof.signature,
        certificateChain: Array.isArray(proof.certificateChain)
            ? proof.certificateChain.map((der) => (bytesFrom(der) ? Buffer.from(bytesFrom(der)) : der))
            : proof.certificateChain,
    };
}

/**
 * Carry the original proof (and forwarded bot identity, when
 * the edit lacks it) into edited message content, only under
 * assessBotSignatureEditCarry's byte-identical rule. The edit
 * store overwrite would otherwise drop the proof even though
 * the signed bytes never changed. Mutates `editedContent`
 * only when carrying.
 *
 * @param {object} originalMessage - Original content or WAMessage.
 * @param {object} editedContent - Edited message content.
 * @returns {{carried: boolean, reason: string}} Carry decision.
 */
export function carryBotSignatureProofToEdit(originalMessage, editedContent) {
    const original = extractBotSignatureInput(originalMessage?.message ?? originalMessage);
    const edited = extractBotSignatureInput(editedContent);
    const decision = assessBotSignatureEditCarry(original, edited);
    if (!decision.carried || !editedContent || typeof editedContent !== 'object') {
        return decision;
    }
    editedContent.messageContextInfo ??= {};
    editedContent.messageContextInfo.botMetadata ??= {};
    editedContent.messageContextInfo.botMetadata.verificationMetadata ??= {};
    editedContent.messageContextInfo.botMetadata.verificationMetadata.proofs =
        original.proofs.map(cloneProof);
    const rich = editedContent.richResponseMessage;
    if (rich && typeof rich === 'object' && original.botJid) {
        rich.contextInfo ??= {};
        rich.contextInfo.forwardedAiBotMessageInfo ??= {
            botJid: original.botJid,
            ...(original.botName ? { botName: original.botName } : {}),
            ...(original.creatorName ? { creatorName: original.creatorName } : {}),
        };
    }
    return decision;
}
