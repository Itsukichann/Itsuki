/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Patch fragment: domain-qualified device-list cache keys.
 *
 * Baileys 7.2.4 keys userDevicesCache by the bare user
 * part in both getUSyncDevices (lib/Socket/messages-send.js)
 * and handleDevicesNotification (lib/Socket/messages-recv.js),
 * so a PN, a LID, and a bot account sharing a user part
 * read and overwrite each other's cached device lists.
 * Cache keys become the normalized user JID
 * (user@server); hosted devices fold back to their account
 * domain (hosted -> s.whatsapp.net, hosted.lid -> lid) so a
 * device-99 entry never splits an account's list. The
 * persisted `device-list` record keeps its bare-user key:
 * libsignal migration and the bot's device maintenance
 * read that shape.
 *
 * Idempotent and fail-closed: an anchor that is neither
 * already patched nor present verbatim is reported, never
 * guessed at.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SEND_REPLACEMENTS = [
    [
        `        if (useCache && userDevicesCache.mget) {
            const usersToFetch = jidsWithUser.map(j => j?.user).filter(Boolean);
            mgetDevices = await userDevicesCache.mget(usersToFetch);
        }`,
        `        if (useCache && userDevicesCache.mget) {
            // Cache keys are domain-qualified user JIDs, so PN, LID,
            // and bot accounts sharing a user part never collide.
            const cacheKeys = jidsWithUser.map(j => j?.jid).filter(Boolean);
            mgetDevices = await userDevicesCache.mget(cacheKeys);
        }`,
    ],
    [
        `                const devices = mgetDevices?.[user] ||
                    (userDevicesCache.mget ? undefined : (await userDevicesCache.get(user)));`,
        `                const devices = mgetDevices?.[jid] ||
                    (userDevicesCache.mget ? undefined : (await userDevicesCache.get(jid)));`,
    ],
    [
        `            await devicesMutex.mutex(async () => {
                if (userDevicesCache.mset) {
                    // if the cache supports mset, we can set all devices in one go
                    await userDevicesCache.mset(Object.entries(deviceMap).map(([key, value]) => ({ key, value })));
                }
                else {
                    for (const key in deviceMap) {
                        if (deviceMap[key])
                            await userDevicesCache.set(key, deviceMap[key]);
                    }
                }
            });`,
        `            const deviceCacheMap = {};
            for (const [user, userDevices] of Object.entries(deviceMap)) {
                const account = userDevices.find(d => d.device === 0)
                    ?? userDevices.find(d => d.server !== 'hosted' && d.server !== 'hosted.lid')
                    ?? userDevices[0];
                deviceCacheMap[\`\${user}@\${account.server}\`] = userDevices;
            }
            await devicesMutex.mutex(async () => {
                if (userDevicesCache.mset) {
                    // if the cache supports mset, we can set all devices in one go
                    await userDevicesCache.mset(Object.entries(deviceCacheMap).map(([key, value]) => ({ key, value })));
                }
                else {
                    for (const key in deviceCacheMap) {
                        if (deviceCacheMap[key])
                            await userDevicesCache.set(key, deviceCacheMap[key]);
                    }
                }
            });`,
    ],
];

const RECV_REPLACEMENTS = [
    [
        `            const byUser = new Map();
            for (const d of decoded) {
                const list = byUser.get(d.user) || [];
                list.push(d);
                byUser.set(d.user, list);
            }
            for (const [user, entries] of byUser) {`,
        `            const byUser = new Map();
            for (const d of decoded) {
                // Domain-qualified cache key; hosted devices belong
                // to their PN/LID account entry.
                const accountServer = d.server === 'hosted' ? 's.whatsapp.net'
                    : d.server === 'hosted.lid' ? 'lid' : d.server;
                const cacheKey = \`\${d.user}@\${accountServer}\`;
                const list = byUser.get(cacheKey) || [];
                list.push(d);
                byUser.set(cacheKey, list);
            }
            for (const [cacheKey, entries] of byUser) {
                const user = cacheKey;`,
    ],
    [
        `                    await userDevicesCache?.del(user);
                    continue;`,
        `                    await userDevicesCache?.del(cacheKey);
                    continue;`,
    ],
    [
        '                const existingCache = (await userDevicesCache?.get(user)) || [];',
        '                const existingCache = (await userDevicesCache?.get(cacheKey)) || [];',
    ],
    [
        `                if (updatedDevices.length === 0) {
                    await userDevicesCache?.del(user);
                }
                else {
                    await userDevicesCache?.set(user, updatedDevices);
                }`,
        `                if (updatedDevices.length === 0) {
                    await userDevicesCache?.del(cacheKey);
                }
                else {
                    await userDevicesCache?.set(cacheKey, updatedDevices);
                }`,
    ],
];

function applyReplacements(source, replacements, label) {
    const failures = [];
    let patched = String(source);
    replacements.forEach(([before, after], index) => {
        if (patched.includes(after)) {
            return;
        }
        if (!patched.includes(before)) {
            failures.push(`${label} replacement ${index + 1}: anchor not found`);
            return;
        }
        patched = patched.replace(before, after);
    });
    return { source: patched, changed: patched !== source, failures };
}

/**
 * Apply the fragment to messages-send.js source text.
 *
 * @param {string} source - lib/Socket/messages-send.js contents.
 * @returns {{source: string, changed: boolean, failures: string[]}} Patched source and any anchor failures.
 */
export function applyDeviceCacheDomainSendPatch(source) {
    return applyReplacements(source, SEND_REPLACEMENTS, 'device-cache-domain messages-send');
}

/**
 * Apply the fragment to messages-recv.js source text.
 *
 * @param {string} source - lib/Socket/messages-recv.js contents.
 * @returns {{source: string, changed: boolean, failures: string[]}} Patched source and any anchor failures.
 */
export function applyDeviceCacheDomainRecvPatch(source) {
    return applyReplacements(source, RECV_REPLACEMENTS, 'device-cache-domain messages-recv');
}

/**
 * Apply the fragment to a Baileys lib directory in place.
 *
 * @param {string} baileysLibDir - Path to node_modules/@whiskeysockets/baileys/lib.
 * @returns {string[]} Failure messages, empty on success.
 */
export function applyDeviceCacheDomainPatchFile(baileysLibDir) {
    const failures = [];
    const targets = [
        ['messages-send.js', applyDeviceCacheDomainSendPatch],
        ['messages-recv.js', applyDeviceCacheDomainRecvPatch],
    ];
    for (const [file, apply] of targets) {
        const path = join(baileysLibDir, 'Socket', file);
        let source;
        try {
            source = readFileSync(path, 'utf8');
        } catch (error) {
            failures.push(`${path}: cannot read (${error.code ?? error.message})`);
            continue;
        }
        const result = apply(source);
        if (result.changed && result.failures.length === 0) {
            writeFileSync(path, result.source);
        }
        failures.push(...result.failures.map((failure) => `${path}: ${failure}`));
    }
    return failures;
}
