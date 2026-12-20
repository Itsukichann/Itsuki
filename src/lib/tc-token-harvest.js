/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Harvest the sender TC token carried on an incoming DM
 * stanza (<tctoken t="...">bytes</tctoken>) into Baileys'
 * tctoken store. Baileys 7.2.4 only stores tokens from
 * privacy notifications and issuance results
 * (storeTcTokensFromIqResult in lib/Utils/tc-token-utils.js);
 * a token arriving on a message stanza is dropped, even
 * though that is exactly the token needed to answer a
 * first-contact DM without a 463. Storage follows Baileys:
 * resolveTcTokenJid picks the LID form when known and
 * commitTcTokenWithIndex writes the entry plus the __index
 * sentinel atomically. Neither is exported from the package
 * root, so they are loaded from the deep path the bot
 * already uses for reporting-utils. No chat or message
 * lookup gates the write, so a token from a sender with no
 * stored chat yet (orphan) is kept the same way. Token
 * bytes are never logged and are redacted from stored raw
 * stanzas; only the JID, timestamp, and length are.
 */

const BOT_PHONE_REGEX = /^1313555\d{4}$|^131655500\d{2}$/;
const REGULAR_SERVERS = new Set(['s.whatsapp.net', 'c.us', 'lid', 'hosted', 'hosted.lid']);

function parseJid(jid) {
    if (typeof jid !== 'string') {
        return undefined;
    }
    const at = jid.indexOf('@');
    if (at < 1) {
        return undefined;
    }
    const user = jid.slice(0, at).split(':')[0].split('_')[0];
    const server = jid.slice(at + 1);
    return user && server ? { user, server } : undefined;
}

function normalizedUser(jid) {
    const parsed = parseJid(jid);
    if (!parsed) {
        return undefined;
    }
    return `${parsed.user}@${parsed.server === 'c.us' ? 's.whatsapp.net' : parsed.server}`;
}

function isRegularUser(jid) {
    const parsed = parseJid(jid);
    return Boolean(parsed)
        && parsed.user !== '0'
        && !BOT_PHONE_REGEX.test(parsed.user)
        && REGULAR_SERVERS.has(parsed.server);
}

/**
 * Parse a sender TC token from an incoming DM stanza.
 *
 * @param {object} node - Raw incoming stanza node.
 * @param {string[]} [ownJids] - Own PN/LID JIDs to exclude.
 * @returns {{from: string, token: Uint8Array, timestamp: string} | undefined} Parsed token.
 */
export function parseSenderTcToken(node, ownJids = []) {
    if (node?.tag !== 'message') {
        return undefined;
    }
    const from = normalizedUser(node.attrs?.from);
    if (!from || !isRegularUser(from)) {
        return undefined;
    }
    const ownUsers = new Set(ownJids.map((jid) => parseJid(jid)?.user).filter(Boolean));
    if (ownUsers.has(parseJid(from).user)) {
        return undefined;
    }
    const child = (Array.isArray(node.content) ? node.content : [])
        .find((entry) => entry?.tag === 'tctoken');
    if (!(child?.content instanceof Uint8Array) || child.content.length === 0) {
        return undefined;
    }
    const timestamp = Number(child.attrs?.t ?? node.attrs?.t);
    if (!Number.isFinite(timestamp) || timestamp <= 0) {
        return undefined;
    }
    return { from, token: new Uint8Array(child.content), timestamp: String(Math.floor(timestamp)) };
}

function sameBytes(left, right) {
    if (!(left instanceof Uint8Array) || left.length !== right.length) {
        return false;
    }
    return left.every((byte, index) => byte === right[index]);
}

async function baileysTcTokenUtils() {
    return import('@whiskeysockets/baileys/lib/Utils/tc-token-utils.js');
}

/**
 * Store one parsed sender token, keeping any newer stored
 * token and the senderTimestamp issuance state.
 *
 * @param {object} parsed - From parseSenderTcToken.
 * @param {object} opts
 * @param {object} opts.keys - Transactional Signal key store (suki.authState.keys).
 * @param {(jid: string) => Promise<string | null>} [opts.getLIDForPN] - LID resolver.
 * @param {Function} [opts.commit] - commitTcTokenWithIndex override for tests.
 * @param {Function} [opts.resolveStorageJid] - resolveTcTokenJid override for tests.
 * @param {import('pino').Logger} [opts.logger]
 * @returns {Promise<object>} Outcome; never carries token bytes.
 */
export async function storeSenderTcToken(parsed, opts) {
    const utils = opts.commit && opts.resolveStorageJid ? undefined : await baileysTcTokenUtils();
    const commit = opts.commit ?? utils.commitTcTokenWithIndex;
    const resolveStorageJid = opts.resolveStorageJid ?? utils.resolveTcTokenJid;
    const storageJid = await resolveStorageJid(parsed.from, opts.getLIDForPN ?? (async () => null));
    const existing = (await opts.keys.get('tctoken', [storageJid]))?.[storageJid];
    const existingTs = Number(existing?.timestamp) || 0;
    if (existingTs > Number(parsed.timestamp)) {
        return { stored: false, reason: 'newer-token-kept', jid: storageJid };
    }
    if (existingTs === Number(parsed.timestamp) && sameBytes(existing?.token, parsed.token)) {
        return { stored: false, reason: 'duplicate', jid: storageJid };
    }
    await commit(opts.keys, [storageJid], {
        [storageJid]: {
            ...existing,
            token: Buffer.from(parsed.token),
            timestamp: parsed.timestamp,
        },
    });
    opts.logger?.info(
        { jid: storageJid, timestamp: parsed.timestamp, tokenLength: parsed.token.length },
        'sender tctoken harvested from incoming DM',
    );
    return { stored: true, jid: storageJid, timestamp: parsed.timestamp };
}

/**
 * Frame handler harvesting sender TC tokens from DMs.
 *
 * @param {object} opts
 * @param {object} opts.suki - Baileys socket (authState.keys, signalRepository, user).
 * @param {import('pino').Logger} [opts.logger]
 * @param {boolean} [opts.enabled] - Default true.
 * @param {Function} [opts.commit] - Test override, see storeSenderTcToken.
 * @param {Function} [opts.resolveStorageJid] - Test override, see storeSenderTcToken.
 * @returns {{handleFrame: (node: object) => Promise<object>}} Handler.
 */
export function createTcTokenHarvester(opts) {
    const log = opts.logger?.child({ module: 'tc-token-harvest' });
    async function handleFrame(node) {
        if (opts.enabled === false) {
            return { handled: false };
        }
        const ownJids = [opts.suki?.user?.id, opts.suki?.user?.lid].filter(Boolean);
        const parsed = parseSenderTcToken(node, ownJids);
        if (!parsed) {
            return { handled: false };
        }
        const lidMapping = opts.suki?.signalRepository?.lidMapping;
        const outcome = await storeSenderTcToken(parsed, {
            keys: opts.suki.authState.keys,
            getLIDForPN: lidMapping?.getLIDForPN?.bind(lidMapping),
            commit: opts.commit,
            resolveStorageJid: opts.resolveStorageJid,
            logger: log,
        });
        return { handled: true, ...outcome };
    }
    return { handleFrame };
}

/**
 * Clone a stanza with every tctoken body replaced by its
 * length, for raw stanza storage.
 *
 * @param {object} node - Raw stanza node.
 * @returns {object} Redacted clone; the input is untouched.
 */
export function redactTcTokenStanza(node) {
    if (!node || typeof node !== 'object') {
        return node;
    }
    if (node.tag === 'tctoken' && node.content instanceof Uint8Array) {
        return {
            ...node,
            attrs: { ...node.attrs, _redactedLength: String(node.content.length) },
            content: undefined,
        };
    }
    if (!Array.isArray(node.content)) {
        return node;
    }
    return { ...node, content: node.content.map((child) => redactTcTokenStanza(child)) };
}
