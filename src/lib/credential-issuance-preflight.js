/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Pure eligibility/preflight verdicts for credential issuance
 * (CanonicalAuth, ACS, OHAI, Waffle). No imports and no I/O:
 * callers pass facts they already hold, so a preflight never
 * requests a challenge, token, nonce, or certificate.
 *
 * Evidence boundary in this tree: CanonicalAuth payloads ride
 * a whatsapp_web XController session the companion does not
 * have (canonical-auth.js), OHAI only proves HPKE primitives
 * plus a MEX key-config fetch (ohai-hpke.js), and Waffle only
 * proves observe-only link state (waffle-link-observe.js);
 * the local wa-diff data names their modules but carries no
 * issuance payload shape for them. ACS is the one companion
 * iq path already implemented (acs-probe.js), so it is the
 * only verdict that can become issuanceReady, and only for
 * an explicit owner mint request.
 */

const OHAI_EXPIRY_SKEW_SECONDS = 60;

/**
 * @param {unknown} value - Raw AB prop value.
 * @returns {'on'|'off'|'unknown'} Interpreted state.
 */
export function abPropState(value) {
    if (value === true || value === 1 || value === '1' || value === 'true') {
        return 'on';
    }
    if (value === false || value === 0 || value === '0' || value === 'false') {
        return 'off';
    }
    return 'unknown';
}

function verdict(system, label, fields) {
    return {
        system,
        label,
        eligible: false,
        issuanceReady: false,
        blockers: [],
        warnings: [],
        safeguards: [],
        nextSafeStep: '',
        mintAttempted: false,
        ...fields,
    };
}

/**
 * @param {object} [facts]
 * @param {boolean} [facts.keyEligible] - Companion-LID/noise-key verdict.
 * @param {string[]} [facts.keyReasons] - Key eligibility failure reasons.
 * @param {Record<string, unknown>} [facts.abProps] - Fetched AB values by name.
 * @param {boolean} [facts.hasWhatsappWebSession] - XController session present.
 * @param {boolean} [facts.flowImplemented] - Challenge/token flow implemented.
 * @returns {object} Preflight verdict, nothing requested.
 */
export function classifyCanonicalIssuance(facts = {}) {
    const abStates = Object.fromEntries(
        Object.entries(facts.abProps ?? {}).map(([name, value]) => [name, abPropState(value)]),
    );
    const warnings = Object.entries(abStates)
        .filter(([, state]) => state !== 'on')
        .map(([name, state]) => `AB ${name} ${state === 'off' ? 'mati' : 'tidak terbukti aktif'}; gating persis Auth V2 belum terbukti dari modul lokal`);
    const blockers = [...(facts.keyReasons ?? [])];
    if (!facts.hasWhatsappWebSession) {
        blockers.push('transport whatsapp_web (cookie/CSRF XController) tidak ada di companion');
    }
    if (!facts.flowImplemented) {
        blockers.push('flow challenge/token belum diimplementasikan; POST token adalah issuance tidak reversible');
    }
    const eligible = facts.keyEligible === true;
    return verdict('canonical', 'CanonicalAuth', {
        eligible,
        issuanceReady: eligible && blockers.length === 0,
        blockers,
        warnings,
        abStates,
        safeguards: ['signlocal challenge acak lokal saja', 'nonce HP tidak diminta'],
        nextSafeStep: '.canonicalauth signlocal|payload',
    });
}

/**
 * @param {object} [facts]
 * @param {string} [facts.project] - Requested ACS project.
 * @param {string[]} [facts.knownProjects] - Projects proven in acs-probe.js.
 * @param {boolean} [facts.socketReady] - Own user id plus query/tag functions present.
 * @param {boolean} [facts.explicitMintRequest] - Owner explicitly asked to mint once.
 * @returns {object} Preflight verdict, nothing requested.
 */
export function classifyAcsIssuance(facts = {}) {
    const blockers = [];
    if (!facts.knownProjects?.includes(facts.project)) {
        blockers.push(`proyek ACS tidak dikenal: ${facts.project ?? '-'}`);
    }
    if (!facts.socketReady) {
        blockers.push('socket belum siap (user id/query/generateMessageTag tidak lengkap)');
    }
    if (!facts.explicitMintRequest) {
        blockers.push('preflight saja; mint hanya lewat perintah eksplisit owner');
    }
    const eligible = facts.knownProjects?.includes(facts.project) === true
        && facts.socketReady === true;
    return verdict('acs', 'ACS', {
        eligible,
        issuanceReady: blockers.length === 0,
        blockers,
        safeguards: ['satu iq sign_credential', 'tanpa retry/farming', 'tidak di-redeem/disimpan/ditampilkan'],
        nextSafeStep: '.acsprobe preflight [proyek]',
    });
}

/**
 * Structural verdict for an ACS sign_credential reply. A
 * successful unblind alone does not verify the credential:
 * the DLEQ proof equation is not in the local wa-diff data,
 * so credentialVerified stays false until it is proven.
 *
 * @param {object} [facts] - Reply field sizes and echo.
 * @returns {object} Shape verdict with failure reasons.
 */
export function classifyAcsResponseShape(facts = {}) {
    const reasons = [];
    for (const [field, label] of [
        ['signedBytes', 'signed_credential'],
        ['publicKeyBytes', 'acs_public_key'],
        ['proofCBytes', 'dleq_proof c'],
        ['proofSBytes', 'dleq_proof s'],
    ]) {
        if (facts[field] !== 32) {
            reasons.push(`${label} bukan 32 byte`);
        }
    }
    const projectEchoMatches = facts.expectedProject === undefined
        ? undefined
        : facts.projectEcho === facts.expectedProject;
    if (projectEchoMatches === false) {
        reasons.push('project_name echo tidak cocok dengan proyek yang diminta');
    }
    if (facts.unblindOk !== true) {
        reasons.push('unblind lokal gagal atau belum dijalankan');
    }
    const structuralOk = reasons.length === 0;
    return {
        ok: structuralOk,
        structuralOk,
        projectEchoMatches,
        proofPresent: facts.proofCBytes === 32 && facts.proofSBytes === 32,
        dleqVerified: false,
        credentialVerified: false,
        reasons,
    };
}

/**
 * @param {object} [facts]
 * @param {object|null} [facts.config] - fetchOhaiKeyConfig result, if already fetched.
 * @param {number} [facts.nowSeconds] - Current epoch seconds.
 * @param {boolean} [facts.gatewayFlowProven] - Gateway request shape proven.
 * @returns {object} Preflight verdict, nothing requested.
 */
export function classifyOhaiIssuance(facts = {}) {
    const config = facts.config ?? null;
    const nowSeconds = facts.nowSeconds ?? Math.floor(Date.now() / 1000);
    const sealBlockers = [];
    if (!config) {
        sealBlockers.push('config kunci OHAI belum di-fetch; preflight tidak mengirim iq');
    } else if (!config.ok) {
        sealBlockers.push(`config kunci OHAI tidak tersedia (${config.reason ?? 'tidak dikenal'})`);
    } else {
        if (config.idsSupported !== true) {
            sealBlockers.push('kem/kdf/aead config tidak didukung primitif HPKE lokal');
        }
        if (config.publicKeyBytes !== 32) {
            sealBlockers.push('public key config bukan 32 byte');
        }
        if (config.keyId === undefined || config.keyId === null || config.keyId === '') {
            sealBlockers.push('key_id config tidak ada');
        }
        if (!Number.isSafeInteger(config.expirationDate)
            || config.expirationDate <= nowSeconds + OHAI_EXPIRY_SKEW_SECONDS) {
            sealBlockers.push('config kunci OHAI kedaluwarsa atau hampir kedaluwarsa');
        }
    }
    const blockers = [...sealBlockers];
    if (!facts.gatewayFlowProven) {
        blockers.push('bentuk request gateway OHAI belum terbukti dari modul lokal');
    }
    const eligibleForLocalSeal = sealBlockers.length === 0;
    return verdict('ohai', 'OHAI', {
        eligible: eligibleForLocalSeal,
        eligibleForLocalSeal,
        issuanceReady: eligibleForLocalSeal && blockers.length === 0,
        blockers,
        safeguards: ['HPKE self-test lokal saja', 'plaintext tidak di-seal ke kunci server'],
        nextSafeStep: '.ohaiprobe preflight',
    });
}

/**
 * @param {object} [facts]
 * @param {string} [facts.observedState] - observeWaffleLink state.
 * @param {boolean} [facts.payloadShapeProven] - Issuance stanza shape proven.
 * @returns {object} Preflight verdict, nothing requested.
 */
export function classifyWaffleIssuance(facts = {}) {
    const blockers = [];
    if (!facts.payloadShapeProven) {
        blockers.push('bentuk stanza issuance/link Waffle belum terbukti; data wa-diff lokal hanya memuat nama modul');
    }
    blockers.push('gating dan efek link/token Waffle belum terbukti aman untuk akun sendiri');
    return verdict('waffle', 'Waffle', {
        eligible: false,
        issuanceReady: false,
        blockers,
        observedState: facts.observedState ?? 'no-waffle-state-observed',
        safeguards: ['observasi pesan yang sudah ada saja', 'tidak link/unlink, tidak minta token/sertifikat'],
        nextSafeStep: '.waffle preflight',
    });
}

/**
 * @param {object} [facts] - Per-system facts, keyed by system.
 * @returns {{verdicts: object[], readySystems: string[], mintAttempted: boolean}} Aggregate preflight.
 */
export function credentialIssuancePreflight(facts = {}) {
    const verdicts = [
        classifyCanonicalIssuance(facts.canonical),
        classifyAcsIssuance(facts.acs),
        classifyOhaiIssuance(facts.ohai),
        classifyWaffleIssuance(facts.waffle),
    ];
    return {
        verdicts,
        readySystems: verdicts.filter((entry) => entry.issuanceReady).map((entry) => entry.system),
        mintAttempted: false,
    };
}

/**
 * @param {object} entry - One preflight verdict.
 * @returns {string[]} User-facing lines, no secret material.
 */
export function formatPreflightVerdict(entry) {
    const lines = [
        `${entry.label}: eligible ${entry.eligible ? 'ya' : 'tidak'}, issuance siap ${entry.issuanceReady ? 'ya' : 'TIDAK'}`,
    ];
    for (const blocker of entry.blockers) {
        lines.push(`- penghalang: ${blocker}`);
    }
    for (const warning of entry.warnings ?? []) {
        lines.push(`- peringatan: ${warning}`);
    }
    if (entry.safeguards.length) {
        lines.push(`- pengaman: ${entry.safeguards.join('; ')}`);
    }
    lines.push(`- langkah aman: ${entry.nextSafeStep}; tidak ada token/challenge/nonce diminta`);
    return lines;
}
