/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Cleanup audit for @bot device-0 Signal rows, dry-run only.
 * retry-guards.js already counts every @bot session/identity row
 * (botSessionCleanupDryRun); this narrows to the device-0 shape
 * WA Web's agent cleanup targets, so a future purge decision has
 * exact numbers instead of a broad count. Baileys 7.2.4 stores
 * Signal rows by address id with no bot-agent cleanup of its own.
 * Nothing is deleted here and there is no apply path: the exact
 * live @bot address shape still has to be proven before any
 * purge, exactly as retry-guards.js notes.
 */

const TYPES = ['session', 'identity', 'device-list', 'sender-key'];

/**
 * Classify one Signal store id as a @bot device-0 row.
 * Pure; accepts the address shapes seen in the store
 * (`user.device`, `user@bot`, `user.0@bot`, `user:0@bot`).
 *
 * @param {unknown} id - Signal store id.
 * @returns {{bot: boolean, deviceZero: boolean, shape: string}} Verdict.
 */
export function classifyBotDeviceZeroId(id) {
    const text = String(id ?? '');
    const bot = text.includes('@bot') || /(^|[._])bot([._]|$)/.test(text);
    if (!bot) {
        return { bot: false, deviceZero: false, shape: 'not-bot' };
    }
    if (/[:.]0(@|_|$)/.test(text)) {
        return { bot: true, deviceZero: true, shape: 'explicit-device-0' };
    }
    if (/^\d+@bot$/.test(text) || /^\d+$/.test(text.replace(/@bot$/, ''))) {
        return { bot: true, deviceZero: true, shape: 'bare-user-implicit-0' };
    }
    if (/[:.]\d+(@|_|$)/.test(text)) {
        return { bot: true, deviceZero: false, shape: 'bot-other-device' };
    }
    return { bot: true, deviceZero: false, shape: 'bot-unparsed' };
}

/**
 * Dry-run scan: counts @bot device-0 rows per Signal type.
 * Deletes nothing, ever.
 *
 * @param {object} keys - Signal key store with listIds.
 * @returns {Promise<object>} Counts, shapes, and a few examples.
 */
export async function botDeviceZeroCleanupDryRun(keys) {
    const result = {
        dryRun: true,
        deleted: 0,
        perType: {},
        shapes: {},
        examples: [],
        errors: {},
    };
    for (const type of TYPES) {
        result.perType[type] = { total: 0, bot: 0, deviceZero: 0 };
        try {
            if (typeof keys?.listIds !== 'function') {
                result.errors[type] = 'listIds-unavailable';
                continue;
            }
            for await (const id of keys.listIds(type)) {
                const verdict = classifyBotDeviceZeroId(id);
                result.perType[type].total += 1;
                if (verdict.bot) {
                    result.perType[type].bot += 1;
                    result.shapes[verdict.shape] = (result.shapes[verdict.shape] ?? 0) + 1;
                }
                if (verdict.deviceZero) {
                    result.perType[type].deviceZero += 1;
                    if (result.examples.length < 10) {
                        result.examples.push(`${type}:${id}`);
                    }
                }
            }
        } catch (error) {
            result.errors[type] = String(error?.message ?? error);
        }
    }
    result.deviceZeroTotal = Object.values(result.perType)
        .reduce((sum, counts) => sum + counts.deviceZero, 0);
    return result;
}
