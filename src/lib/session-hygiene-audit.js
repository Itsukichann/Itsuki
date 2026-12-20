/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Cross-category Signal store hygiene audit, read-only.
 *
 * Baileys checked first: the auth key store exposes listIds
 * per category, which is all this audit needs; no key value
 * is ever read. Existing bot tools cover narrower slices
 * (empty session rows, corrupt session rows, prekey count),
 * but nothing cross-checks the categories against each
 * other: sessions for users with no device-list record,
 * session devices absent from that user's stored device
 * list, identity rows without any session (and the reverse),
 * malformed session ids, and prekey id range/gaps.
 *
 * A finding is a signal, not proof of corruption: a missing
 * device-list record often just means the list was never
 * fetched, and identity-without-session is normal after a
 * session reset. Nothing is deleted or repaired here.
 */

export const HYGIENE_CATEGORIES = [
    'session',
    'pre-key',
    'sender-key',
    'identity-key',
    'device-list',
    'app-state-sync-key',
    'sender-key-memory',
    'tctoken',
];

const SESSION_ID_PATTERN = /^([^._]+)(?:_(\d+))?\.(\d+)(_status)?$/;
const MAX_EXAMPLES = 10;

async function listCategoryIds(keys, category) {
    const ids = [];
    if (typeof keys?.listIds === 'function') {
        for await (const id of keys.listIds(category)) {
            ids.push(String(id));
        }
        return ids;
    }
    if (typeof keys?.list === 'function') {
        for await (const [id] of keys.list(category)) {
            ids.push(String(id));
        }
        return ids;
    }
    throw new Error('key store tidak menyediakan listIds/list');
}

/**
 * Parse one stored session row id.
 *
 * @param {string} id - Session row id, user[_domain].device.
 * @returns {object | undefined} Parsed parts.
 */
export function parseSessionRowId(id) {
    const match = SESSION_ID_PATTERN.exec(String(id ?? ''));
    if (!match) {
        return undefined;
    }
    return {
        user: match[1],
        domain: match[2] !== undefined ? Number(match[2]) : 0,
        device: Number(match[3]),
        statusScoped: Boolean(match[4]),
    };
}

/**
 * Audit the Signal key store across categories. Read-only;
 * only row ids are listed, never values.
 *
 * @param {object} opts
 * @param {object} opts.keys - Signal key store with listIds.
 * @param {string[]} [opts.ownUsers] - Own user parts.
 * @returns {Promise<object>} Counts and hygiene findings.
 */
export async function auditSessionHygiene(opts) {
    const own = new Set(opts.ownUsers ?? []);
    const idsByCategory = {};
    const unavailable = [];
    for (const category of HYGIENE_CATEGORIES) {
        try {
            idsByCategory[category] = await listCategoryIds(opts.keys, category);
        } catch {
            idsByCategory[category] = [];
            unavailable.push(category);
        }
    }
    const sessions = idsByCategory.session.map((id) => ({ id, parsed: parseSessionRowId(id) }));
    const malformed = sessions.filter((entry) => !entry.parsed);
    const sessionUsers = new Set(sessions.map((entry) => entry.parsed?.user).filter(Boolean));
    const deviceListUsers = new Set(idsByCategory['device-list']);
    const identityUsers = new Set(
        idsByCategory['identity-key'].map((id) => parseSessionRowId(id)?.user ?? id.split(/[._]/)[0]),
    );
    const preKeyIds = idsByCategory['pre-key']
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id >= 0)
        .sort((a, b) => a - b);
    const preKeyGaps = preKeyIds.length > 1
        ? (preKeyIds[preKeyIds.length - 1] - preKeyIds[0] + 1) - preKeyIds.length
        : 0;
    const examples = (list) => list.slice(0, MAX_EXAMPLES);
    return {
        counts: Object.fromEntries(
            Object.entries(idsByCategory).map(([category, ids]) => [category, ids.length]),
        ),
        unavailable,
        malformedSessionIds: examples(malformed.map((entry) => entry.id)),
        malformedSessionCount: malformed.length,
        statusScopedSessions: sessions.filter((entry) => entry.parsed?.statusScoped).length,
        ownSessions: sessions.filter((entry) => own.has(entry.parsed?.user)).length,
        sessionUsersWithoutDeviceList: examples(
            [...sessionUsers].filter((user) => !deviceListUsers.has(user) && !own.has(user)),
        ),
        sessionUsersWithoutDeviceListCount: [...sessionUsers]
            .filter((user) => !deviceListUsers.has(user) && !own.has(user)).length,
        deviceListUsersWithoutSession: examples(
            [...deviceListUsers].filter((user) => !sessionUsers.has(user) && !own.has(user)),
        ),
        identityWithoutSessionCount: [...identityUsers]
            .filter((user) => !sessionUsers.has(user)).length,
        sessionWithoutIdentityCount: [...sessionUsers]
            .filter((user) => !identityUsers.has(user)).length,
        preKeyRange: preKeyIds.length
            ? { min: preKeyIds[0], max: preKeyIds[preKeyIds.length - 1], gaps: preKeyGaps }
            : undefined,
        senderKeyChats: idsByCategory['sender-key'].length,
    };
}

/**
 * In-memory mock self-test with a fake id-only key store.
 *
 * @returns {Promise<{ok: boolean, checks: string[]}>} Result.
 */
export async function sessionHygieneMockSelfTest() {
    const rows = {
        session: ['111.0', '111.3', '222_1.5', '333.0_status', 'bentuk-aneh', '999.7'],
        'pre-key': ['10', '11', '13', '17'],
        'sender-key': ['120363000000000000@g.us::111.0'],
        'identity-key': ['111.0', '444.0'],
        'device-list': ['111', '555'],
        'app-state-sync-key': ['AAAA'],
        'sender-key-memory': ['status@broadcast'],
        tctoken: ['111@s.whatsapp.net'],
    };
    const keys = {
        async *listIds(category) {
            if (!(category in rows)) {
                throw new Error('kategori tidak dikenal');
            }
            yield* rows[category];
        },
    };
    const audit = await auditSessionHygiene({ keys, ownUsers: ['999'] });
    const checks = [
        `sesi: ${audit.counts.session}, malformed ${audit.malformedSessionCount}, status-scoped ${audit.statusScopedSessions}, own ${audit.ownSessions}`,
        `user sesi tanpa device-list: ${audit.sessionUsersWithoutDeviceListCount} (${audit.sessionUsersWithoutDeviceList.join(',')})`,
        `device-list tanpa sesi: ${audit.deviceListUsersWithoutSession.join(',')}`,
        `identity tanpa sesi ${audit.identityWithoutSessionCount}, sesi tanpa identity ${audit.sessionWithoutIdentityCount}`,
        `prekey ${audit.preKeyRange.min}-${audit.preKeyRange.max}, gap ${audit.preKeyRange.gaps}`,
    ];
    const ok = audit.counts.session === 6
        && audit.malformedSessionCount === 1
        && audit.statusScopedSessions === 1
        && audit.ownSessions === 1
        && audit.sessionUsersWithoutDeviceListCount === 2
        && audit.identityWithoutSessionCount === 1
        && audit.preKeyRange.gaps === 4;
    return { ok, checks };
}
