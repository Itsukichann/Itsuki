const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const MAX_OUTPUT_LENGTH = 2000;

function truncate(text) {
    if (text.length <= MAX_OUTPUT_LENGTH) {
        return text;
    }
    return `${text.slice(0, MAX_OUTPUT_LENGTH)}\n... (dipotong)`;
}

function formatResult(value) {
    if (value === undefined) {
        return 'undefined';
    }
    if (typeof value === 'string') {
        return value;
    }
    try {
        return JSON.stringify(value, null, 2) ?? String(value);
    } catch {
        return String(value);
    }
}

/**
 * Owner-only eval. The snippet runs as one self-contained async
 * IIFE whose scope binds only the separate `suki` variable and
 * `m`; `m.suki` is undefined, and the scope has no access to
 * the config object or the auth handle. Results come back via
 * return or throw, never via console output: snippets must
 * return a value instead of logging it.
 *
 * @param {import('../../context.js').MessageContext} m - Message context.
 * @param {object} opts - Parse results and runtime handles.
 * @param {import('@whiskeysockets/baileys').WASocket} opts.suki - The Baileys socket, as a separate variable.
 * @param {string} opts.text - The snippet to run.
 */
export default {
    name: 'eval',
    aliases: [],
    description: 'Jalankan potongan kode (owner saja).',
    category: 'owner',
    owner: true,
    admin: false,
    groupOnly: false,
    cooldown: 0,
    async run(m, { suki, text }) {
        const code = text.trim();
        if (code === '') {
            await m.reply('Berikan kode untuk dijalankan.');
            return;
        }
        const evaluate = new AsyncFunction('suki', 'm', `return (async () => {\n${code}\n})();`);
        let result;
        try {
            result = await evaluate(suki, m);
        } catch (error) {
            await m.reply(truncate(`Error: ${error?.stack ?? String(error)}`));
            return;
        }
        await m.reply(truncate(formatResult(result)));
    },
};
