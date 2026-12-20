/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Capture-only syncd collection fetch and decode, shared
 * by the observe-only syncd candidates. Baileys 7.2.4
 * provides extractSyncdPatches for the wire shape and
 * decodeSyncdSnapshot/decodeSyncdPatch (MAC-validating)
 * for decryption; the snapshot query stanza mirrors the
 * one syncd-mutation-health.js already sends, which is
 * not exported there. Nothing fetched here is applied:
 * no collection version, LT hash, or app state is saved,
 * and callers receive decoded mutations plus the raw
 * page for structural checks. Baileys' ChatMutation
 * callback carries {syncAction, index} only, so patch
 * operation (SET/REMOVE) is not observable through it
 * and is reported as such by callers.
 */

/**
 * Fetch one collection page (snapshot + patches) without
 * applying it.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} collection - Syncd collection name.
 * @returns {Promise<object | undefined>} Page from extractSyncdPatches.
 */
export async function fetchSyncdCollectionPage(suki, collection) {
    const reply = await suki.query({
        tag: 'iq',
        attrs: { to: 's.whatsapp.net', xmlns: 'w:sync:app:state', type: 'set' },
        content: [{
            tag: 'sync',
            attrs: {},
            content: [{
                tag: 'collection',
                attrs: { name: collection, version: '0', return_snapshot: 'true' },
            }],
        }],
    });
    const { extractSyncdPatches } = await import('@whiskeysockets/baileys');
    let host;
    try {
        host = typeof suki.getMediaHost === 'function' ? suki.getMediaHost() : undefined;
    } catch {
        host = undefined;
    }
    const pages = await extractSyncdPatches(reply, {}, host);
    return pages?.[collection];
}

/**
 * Fetch and decode one collection, capture-only.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} collection - Syncd collection name.
 * @returns {Promise<object>} Page, decoded mutations, and error state.
 */
export async function captureSyncdCollection(suki, collection) {
    const page = await fetchSyncdCollectionPage(suki, collection);
    if (!page) {
        return { collection, absent: true, mutations: [], patches: [] };
    }
    const baileys = await import('@whiskeysockets/baileys');
    const getKey = async (id) => {
        const keys = await suki.authState.keys.get('app-state-sync-key', [id]);
        return keys?.[id];
    };
    const mutations = [];
    const onMutation = (source) => ({ syncAction, index }) => {
        mutations.push({ source, syncAction, index });
    };
    let state;
    let missingKey = false;
    let error;
    try {
        if (page.snapshot) {
            const result = await baileys.decodeSyncdSnapshot(
                collection,
                page.snapshot,
                getKey,
                undefined,
                true,
            );
            state = result.state;
            for (const mutation of Object.values(result.mutationMap ?? {})) {
                onMutation('snapshot')(mutation);
            }
        } else {
            state = baileys.newLTHashState();
        }
    } catch (caught) {
        missingKey = baileys.isMissingKeyError?.(caught) === true
            || /failed to find key/.test(caught?.message ?? '');
        error = caught?.message ?? String(caught);
    }
    const patchErrors = [];
    if (state && !missingKey) {
        for (const patch of page.patches ?? []) {
            try {
                const result = await baileys.decodeSyncdPatch(
                    patch,
                    collection,
                    state,
                    getKey,
                    onMutation('patch'),
                    true,
                );
                const version = Number(patch.version?.version?.toNumber?.() ?? patch.version?.version);
                state = { ...result, version: Number.isFinite(version) ? version : state.version };
            } catch (caught) {
                patchErrors.push(caught?.message ?? String(caught));
            }
        }
    }
    return {
        collection,
        absent: false,
        page,
        snapshot: page.snapshot,
        patches: page.patches ?? [],
        hasMorePatches: !!page.hasMorePatches,
        mutations,
        missingKey,
        error,
        patchErrors,
    };
}
