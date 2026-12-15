/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { basename } from 'node:path';

/**
 * Owner-only reload. Re-scans the command and event plugin
 * directories and replaces the loaded registries, so added,
 * edited, and deleted files take effect without a restart.
 * Router state (cooldowns, anti-spam) and store state are
 * untouched. A failed scan leaves the previous contents in
 * place; the reply lists the files that failed.
 *
 * @param {import('../../core/context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results.
 * @param {() => Promise<{ features: number, handlers: number, failures: import('../../plugins/loader.js').FeatureFailure[] }>} [opts.reloadPlugins] - Reload hook supplied by the router.
 */
export default {
    name: 'reload',
    description: 'Muat ulang command dan handler event dari disk tanpa restart (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 5000,
    async run(m, { reloadPlugins }) {
        if (typeof reloadPlugins !== 'function') {
            await m.reply('Reload tidak tersedia.');
            return;
        }
        const result = await reloadPlugins();
        let reply = `Reload selesai: ${result.features} fitur, ${result.handlers} handler event.`;
        if (result.failures.length > 0) {
            const failed = result.failures
                .map((failure) => {
                    const label = `${basename(failure.file)} (${failure.reason})`;
                    return failure.detail ? `${label}: ${failure.detail}` : label;
                })
                .join('\n');
            reply += `\nGagal (${result.failures.length}):\n${failed}`;
        }
        await m.reply(reply);
    },
};
