/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { getAbProp } from './abprops.js';

/**
 * Status session-scope send investigation, probe-only.
 *
 * WA Web (WAWebEncryptAndSendStatusMsg,
 * WAWebStatusSessionGatingUtils, WASmaxOutStatusPublish
 * StatusEncSessionScopeMixin): when the AB prop
 * status_infra_1_1_session_split is 2 (sender) or 3
 * (forced), status sender-key distributions are encrypted
 * under a separate status-scoped pairwise session per
 * device, and the publish stanza carries
 * <meta session_scope="status"/> so receivers decrypt the
 * distribution in that scope. The meta is only added when
 * at least one distribution rides along.
 *
 * Baileys 7.2.4 has the receive half only:
 * decryptMessage accepts sessionScope 'status' against a
 * separate _status session store, supportsStatusSessions
 * is true, and validateSession/deleteSession understand
 * the scope. encryptMessage takes { jid, data } with no
 * scope option and always encrypts in the default store,
 * and assertSessions injects fetched bundles into the
 * default store too. Adding the meta node alone would
 * therefore tell receivers to decrypt distributions in
 * the status scope that were encrypted in the default
 * scope, breaking status for the audience. A clean send
 * needs scoped encrypt plus scoped bundle injection in
 * Baileys itself, so this module only reports state and
 * never touches the send path.
 *
 * The scoped-send patch itself lives, unwired, in
 * scripts/patch-fragments/status-session-scope-send.js.
 * It is deliberately not applied by postinstall: its
 * anchors still have to be verified against the installed
 * 7.2.4 tree and one small-audience live status has to
 * decrypt before the mode toggle may stay at sender. The
 * plan and mock below prove the routing decision and the
 * two-store encrypt/decrypt shape locally; they do not
 * prove a live audience decrypts, and .statusscope send
 * stays a guarded refusal until that proof exists.
 */

export const STATUS_SESSION_AB_PROP = 'status_infra_1_1_session_split';

const MODE_NAMES = {
    0: 'disabled',
    1: 'receiver',
    2: 'sender',
    3: 'forced',
};

/**
 * @param {unknown} value - Raw AB prop value.
 * @returns {{mode: number | undefined, name: string, senderScope: boolean, receiverScope: boolean}} Gating verdict.
 */
export function describeStatusSessionMode(value) {
    const mode = value !== null && value !== undefined && String(value).trim() !== ''
        && Number.isInteger(Number(value))
        ? Number(value)
        : undefined;
    const valid = mode !== undefined && mode >= 0 && mode <= 3 ? mode : undefined;
    return {
        mode: valid,
        name: valid === undefined ? 'tidak ada/tidak valid' : MODE_NAMES[valid],
        senderScope: valid === 2 || valid === 3,
        receiverScope: valid === 1 || valid === 2 || valid === 3,
    };
}

/**
 * The exact WA Web meta node, kept for reference and
 * tests. It is deliberately not attached to any send:
 * see the module note above.
 *
 * @returns {object} Binary node.
 */
export function statusScopeMetaNode() {
    return { tag: 'meta', attrs: { session_scope: 'status' } };
}

function hasScopedMeta(node) {
    if (!node || typeof node !== 'object') {
        return false;
    }
    if (node.tag === 'meta' && node.attrs?.session_scope === 'status') {
        return true;
    }
    return Array.isArray(node.content) && node.content.some(hasScopedMeta);
}

/**
 * Count stored raw stanzas carrying the status
 * session_scope meta (incoming scoped distributions).
 *
 * @param {object[]} stanzas - Rows from store.getRawStanzas.
 * @returns {{scanned: number, scoped: number}} Counts only.
 */
export function countScopedStanzas(stanzas) {
    const rows = Array.isArray(stanzas) ? stanzas : [];
    return {
        scanned: rows.length,
        scoped: rows.filter((row) => hasScopedMeta(row?.node ?? row)).length,
    };
}

/**
 * Report status session-scope state. Read-only apart
 * from the AB props fetch every .abprops run also does.
 *
 * @param {object} suki - Baileys socket.
 * @param {object} [store] - Bot store, for the raw stanza scan.
 * @returns {Promise<object>} Probe verdict.
 */
export async function probeStatusSessionScope(suki, store) {
    let abValue = null;
    let abError;
    try {
        abValue = await getAbProp(suki, STATUS_SESSION_AB_PROP);
    } catch (error) {
        abError = error?.message ?? String(error);
    }
    let audienceDevices;
    try {
        const memory = await suki.authState?.keys?.get('sender-key-memory', ['status@broadcast']);
        const entry = memory?.['status@broadcast'];
        audienceDevices = entry && typeof entry === 'object' ? Object.keys(entry).length : 0;
    } catch {
        audienceDevices = undefined;
    }
    let stanzaCounts;
    try {
        stanzaCounts = store?.getRawStanzas
            ? countScopedStanzas(store.getRawStanzas({ limit: 500 }))
            : undefined;
    } catch {
        stanzaCounts = undefined;
    }
    return {
        abValue,
        abError,
        gating: describeStatusSessionMode(abValue),
        supportsStatusSessions: suki.signalRepository?.supportsStatusSessions === true,
        audienceDevices,
        stanzaCounts,
    };
}

/**
 * Whether a scoped status send could run on this socket.
 * Scoped decrypt support alone is not enough: without a
 * scoped encrypt plus scoped bundle injection, attaching
 * the meta would break audience decryption, so this stays
 * false until Baileys (or a reviewed patch) exposes both.
 * The capability flags checked here are the ones that patch
 * must add; they do not exist in Baileys 7.2.4.
 *
 * @param {object} suki - Baileys socket.
 * @returns {{sendable: boolean, reasons: string[]}} Verdict.
 */
export function assessStatusScopeSend(suki) {
    const repository = suki?.signalRepository ?? {};
    const reasons = [];
    if (repository.supportsStatusSessions !== true) {
        reasons.push('supportsStatusSessions tidak terdeteksi');
    }
    if (repository.supportsStatusSessionEncrypt !== true) {
        reasons.push('encryptMessage Baileys tidak punya opsi sessionScope status');
    }
    if (repository.supportsStatusSessionInject !== true) {
        reasons.push('assertSessions/injectE2ESession menyuntik bundle ke store default');
    }
    return { sendable: reasons.length === 0, reasons };
}

/**
 * Patch design for a future scoped status send, in apply
 * order. Design only: nothing here patches or sends.
 *
 * @returns {string[]} Ordered patch steps.
 */
export function statusScopePatchDesign() {
    return [
        'Fragment scripts/patch-fragments/status-session-scope-send.js (belum terpasang di postinstall): semua anchor harus cocok di pohon Baileys 7.2.4 terpasang, gagal satu anchor berarti tidak ada file yang ditulis.',
        'libsignal: encryptMessage({ jid, data, sessionScope }) memakai statusStore untuk scope status, store default selain itu; tolak scope lain seperti decryptMessage.',
        'libsignal: injectE2ESession({ jid, session, sessionScope }) processPreKeyBundle ke store scope yang sama; tandai supportsStatusSessionEncrypt/Inject.',
        'Utils/signal + messages-send: parseAndInjectE2ESessions dan assertSessions/assertSessionsForSend menerima sessionScope (validasi sesi + suntik bundle di scope yang sama), hanya untuk fanout status@broadcast saat mode 2/3 dan kedua flag terdeteksi.',
        'messages-send relay status: distribusi sender-key dienkripsi scope status; meta session_scope="status" digabung ke <meta> pertama yang sudah ada (penerima membaca meta pertama) dan hanya bila minimal satu node distribusi benar-benar terbentuk.',
        'Retry/resend tetap scope default: stanza resend dialamatkan ke device peminta, bukan status@broadcast, jadi penerima mendekripsinya di scope default. Reaksi status, status grup, grup, dan broadcast list juga tetap default.',
        'Fallback reversibel: mode kembali ke 1 mengembalikan semua kiriman ke store default tanpa migrasi data; baris sesi _status tetap di samping baris chat dan sender-key-memory tidak perlu direset.',
        'Uji: mock dua-store + stanza konsisten di .statusscope mock, verifikasi anchor di pohon terpasang, lalu satu status live audiens kecil harus terdekripsi sebelum toggle mode sender dipertahankan.',
    ];
}

/**
 * Decide the session scope for one status publish. Scoped
 * only in sender/forced mode with both scoped capabilities
 * present; anything else falls back to the default store
 * with no meta, which is always self-consistent. The meta
 * rides only when at least one distribution node was
 * actually produced for the stanza.
 *
 * @param {object} options - Plan inputs.
 * @param {unknown} options.mode - Configured status session mode (0-3).
 * @param {object} [options.repository] - Signal repository capability flags.
 * @param {number} [options.distributions] - Distribution nodes produced.
 * @returns {{scope: string | undefined, meta: boolean, fallback: boolean, reasons: string[]}} Send plan.
 */
export function planStatusScopeSend({ mode, repository, distributions } = {}) {
    const gating = describeStatusSessionMode(mode);
    const reasons = [];
    if (!gating.senderScope) {
        reasons.push(`mode ${gating.name} bukan sender/forced`);
    }
    if (repository?.supportsStatusSessions !== true) {
        reasons.push('supportsStatusSessions tidak terdeteksi');
    }
    if (repository?.supportsStatusSessionEncrypt !== true) {
        reasons.push('encryptMessage Baileys tidak punya opsi sessionScope status');
    }
    if (repository?.supportsStatusSessionInject !== true) {
        reasons.push('assertSessions/injectE2ESession menyuntik bundle ke store default');
    }
    const scoped = reasons.length === 0;
    return {
        scope: scoped ? 'status' : undefined,
        meta: scoped && Number.isInteger(distributions) && distributions > 0,
        fallback: !scoped,
        reasons,
    };
}

/**
 * Two-store mock of the patched repository shape. Ciphertext
 * is tagged plaintext, not cryptography: the point proven
 * here is routing only, that a session injected and
 * encrypted in the status scope decrypts in that scope,
 * does not decrypt in the default scope, and leaves the
 * default session row untouched.
 *
 * @returns {object} Mock repository with inspectable stores.
 */
export function createStatusScopeMockRepository() {
    const stores = { default: new Map(), status: new Map() };
    const storeFor = (sessionScope) => {
        if (sessionScope !== undefined && sessionScope !== 'status') {
            throw new Error('Unsupported session scope');
        }
        return stores[sessionScope === 'status' ? 'status' : 'default'];
    };
    return {
        supportsStatusSessions: true,
        supportsStatusSessionEncrypt: true,
        supportsStatusSessionInject: true,
        stores,
        injectE2ESession({ jid, session, sessionScope }) {
            storeFor(sessionScope).set(jid, { registrationId: session?.registrationId ?? 0 });
        },
        encryptMessage({ jid, data, sessionScope }) {
            const store = storeFor(sessionScope);
            if (!store.has(jid)) {
                throw new Error('no session in scope');
            }
            const scope = sessionScope === 'status' ? 'status' : 'default';
            return { type: 'pkmsg', ciphertext: Buffer.from(`${scope}:${Buffer.from(data).toString()}`) };
        },
        decryptMessage({ jid, ciphertext, sessionScope }) {
            const store = storeFor(sessionScope);
            if (!store.has(jid)) {
                throw new Error('no session in scope');
            }
            const scope = sessionScope === 'status' ? 'status' : 'default';
            const text = Buffer.from(ciphertext).toString();
            if (!text.startsWith(`${scope}:`)) {
                throw new Error('ciphertext from another scope');
            }
            return Buffer.from(text.slice(scope.length + 1));
        },
    };
}

/**
 * Local mock only: scoped inject/encrypt/decrypt routing.
 *
 * @returns {object} Check verdicts.
 */
export function statusScopeScopedEncryptMockSelfTest() {
    const repository = createStatusScopeMockRepository();
    const jid = 'mock@s.whatsapp.net';
    repository.injectE2ESession({ jid, session: { registrationId: 1 }, sessionScope: 'status' });
    const encrypted = repository.encryptMessage({
        jid,
        data: Buffer.from('sender-key-distribution'),
        sessionScope: 'status',
    });
    const decrypted = repository.decryptMessage({
        jid,
        ciphertext: encrypted.ciphertext,
        sessionScope: 'status',
    });
    let defaultDecryptRejected = false;
    try {
        repository.decryptMessage({ jid, ciphertext: encrypted.ciphertext });
    } catch {
        defaultDecryptRejected = true;
    }
    let invalidScopeRejected = false;
    try {
        repository.encryptMessage({ jid, data: Buffer.from('x'), sessionScope: 'group' });
    } catch {
        invalidScopeRejected = true;
    }
    const plan = planStatusScopeSend({ mode: 2, repository, distributions: 1 });
    const fallbackPlan = planStatusScopeSend({
        mode: 2,
        repository: { supportsStatusSessions: true },
        distributions: 1,
    });
    const receiverPlan = planStatusScopeSend({ mode: 1, repository, distributions: 1 });
    const noDistributionPlan = planStatusScopeSend({ mode: 3, repository, distributions: 0 });
    return {
        scopedRoundtripOk: decrypted.toString() === 'sender-key-distribution',
        defaultStoreUntouched: repository.stores.default.size === 0
            && repository.stores.status.size === 1,
        defaultDecryptRejected,
        invalidScopeRejected,
        senderPlanScopedWithMeta: plan.scope === 'status' && plan.meta && !plan.fallback,
        missingFlagsFallBack: fallbackPlan.scope === undefined
            && !fallbackPlan.meta && fallbackPlan.fallback,
        receiverModeFallsBack: receiverPlan.scope === undefined && receiverPlan.fallback,
        noDistributionsNoMeta: noDistributionPlan.scope === 'status' && !noDistributionPlan.meta,
    };
}

/**
 * Build a mock status publish stanza. Distributions are
 * placeholders; no ciphertext is produced.
 *
 * @param {object} options - Mock inputs.
 * @param {number} options.distributions - Sender-key distributions riding along.
 * @param {boolean} [options.scoped] - Encrypt distributions in status scope.
 * @returns {object} Mock binary node.
 */
export function buildStatusScopeMockStanza({ distributions, scoped = true }) {
    const count = Number.isInteger(distributions) && distributions > 0 ? distributions : 0;
    const participants = Array.from({ length: count }, (_, index) => ({
        tag: 'to',
        attrs: { jid: `mock-${index}@s.whatsapp.net` },
        content: [{
            tag: 'enc',
            attrs: {
                type: 'pkmsg',
                ...(scoped ? { session_scope: 'status' } : {}),
            },
        }],
    }));
    return {
        tag: 'message',
        attrs: { to: 'status@broadcast', type: 'text' },
        content: [
            ...(count > 0 && scoped ? [statusScopeMetaNode()] : []),
            ...(participants.length
                ? [{ tag: 'participants', attrs: {}, content: participants }]
                : []),
            { tag: 'enc', attrs: { type: 'skmsg' } },
        ],
    };
}

function collectEncNodes(node, found = []) {
    if (!node || typeof node !== 'object') {
        return found;
    }
    if (node.tag === 'enc' && node.attrs?.type === 'pkmsg') {
        found.push(node);
    }
    for (const child of Array.isArray(node.content) ? node.content : []) {
        collectEncNodes(child, found);
    }
    return found;
}

/**
 * Validate meta/distribution consistency of a (mock) status
 * stanza: the session_scope meta is present exactly when
 * scoped distributions ride along, and every distribution
 * is scoped when the meta is.
 *
 * @param {object} stanza - Binary node tree.
 * @returns {{ok: boolean, distributions: number, scopedMeta: boolean, reasons: string[]}} Verdict.
 */
export function validateStatusScopeStanza(stanza) {
    const distributions = collectEncNodes(stanza);
    const scopedMeta = hasScopedMeta(stanza);
    const reasons = [];
    const firstMeta = Array.isArray(stanza?.content)
        ? stanza.content.find((node) => node?.tag === 'meta')
        : undefined;
    if (scopedMeta && firstMeta?.attrs?.session_scope !== 'status') {
        reasons.push('meta session_scope bukan meta pertama; penerima membaca meta pertama saja');
    }
    if (scopedMeta && distributions.length === 0) {
        reasons.push('meta session_scope tanpa distribusi');
    }
    if (!scopedMeta && distributions.some((node) => node.attrs?.session_scope === 'status')) {
        reasons.push('distribusi scoped tanpa meta session_scope');
    }
    if (scopedMeta && distributions.some((node) => node.attrs?.session_scope !== 'status')) {
        reasons.push('meta session_scope tetapi ada distribusi scope default');
    }
    return { ok: reasons.length === 0, distributions: distributions.length, scopedMeta, reasons };
}

/**
 * Local mock only: builds and validates placeholder stanzas.
 *
 * @returns {object} Check verdicts.
 */
export function statusScopeMockSelfTest() {
    const scoped = validateStatusScopeStanza(
        buildStatusScopeMockStanza({ distributions: 2 }),
    );
    const noDistributions = validateStatusScopeStanza(
        buildStatusScopeMockStanza({ distributions: 0 }),
    );
    const unscoped = buildStatusScopeMockStanza({ distributions: 1, scoped: false });
    const metaOnly = validateStatusScopeStanza({
        tag: 'message',
        attrs: { to: 'status@broadcast' },
        content: [statusScopeMetaNode()],
    });
    const mixed = validateStatusScopeStanza({
        tag: 'message',
        attrs: { to: 'status@broadcast' },
        content: [
            statusScopeMetaNode(),
            { tag: 'enc', attrs: { type: 'pkmsg' } },
        ],
    });
    const currentBaileys = assessStatusScopeSend({
        signalRepository: { supportsStatusSessions: true },
    });
    const secondMeta = validateStatusScopeStanza({
        tag: 'message',
        attrs: { to: 'status@broadcast' },
        content: [
            { tag: 'meta', attrs: { view_once: 'true' } },
            statusScopeMetaNode(),
            {
                tag: 'enc',
                attrs: { type: 'pkmsg', session_scope: 'status' },
            },
        ],
    });
    return {
        scopedWithDistributionsOk: scoped.ok && scoped.scopedMeta,
        noDistributionsNoMeta: noDistributions.ok && !noDistributions.scopedMeta,
        unscopedHasNoMeta: !hasScopedMeta(unscoped),
        metaOnlyRejected: !metaOnly.ok,
        mixedScopeRejected: !mixed.ok,
        secondMetaRejected: !secondMeta.ok,
        currentBaileysNotSendable: currentBaileys.sendable === false
            && currentBaileys.reasons.length === 2,
        ...statusScopeScopedEncryptMockSelfTest(),
    };
}
