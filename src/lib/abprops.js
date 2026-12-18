/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import configs from './abprops-configs.json' with { type: 'json' };

let cache = null;

/**
 * Fetch AB props from the server and cache them in memory.
 *
 * @param {object} suki - Baileys socket.
 * @returns {Promise<{hash: string, refreshId: string, props: Map<string, string>}>} Fetched props.
 */
export async function fetchAbProps(suki) {
    const response = await suki.query({
        tag: 'iq',
        attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'abt' },
        content: [{ tag: 'props', attrs: { protocol: '1' } }],
    });
    const propsNode = response.content?.find((node) => node.tag === 'props');
    if (!propsNode) {
        throw new Error('respons AB props tidak berisi props');
    }
    const props = new Map();
    for (const node of propsNode.content ?? []) {
        if (node.tag === 'prop' && node.attrs?.config_code) {
            props.set(node.attrs.config_code, node.attrs.config_value);
        }
    }
    cache = {
        hash: propsNode.attrs?.hash ?? '',
        refreshId: propsNode.attrs?.refresh_id ?? '',
        props,
        fetchedAt: Date.now(),
    };
    return cache;
}

/**
 * Read one AB prop by its WA Web config name.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} name - Config name from WAWebABPropsConfigs.
 * @returns {Promise<string | null>} Config value, or null when unknown or absent.
 */
export async function getAbProp(suki, name) {
    const entry = configs[name];
    if (!entry) {
        return null;
    }
    if (!cache) {
        await fetchAbProps(suki);
    }
    return cache.props.get(String(entry[0])) ?? null;
}

/**
 * Search AB prop config names containing a keyword.
 *
 * @param {string} keyword - Keyword to match against config names.
 * @returns {string[]} Matching config names.
 */
export function searchAbPropNames(keyword) {
    const needle = keyword.toLowerCase();
    return Object.keys(configs).filter((name) => name.includes(needle));
}
