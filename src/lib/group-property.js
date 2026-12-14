const UPDATE_GROUP_PROPERTY_QUERY_ID = '9418211574894172';

/**
 * Update a group property through MEX. Properties such as
 * allow_admin_reports have no Baileys method and no toggle in
 * the app's group permissions screen.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} groupJid - Group JID.
 * @param {object} update - Property update, e.g. { allow_admin_reports: true }.
 * @returns {Promise<boolean>} True when the server reports the group ACTIVE.
 */
export async function updateGroupProperty(suki, groupJid, update) {
    const result = await suki.query({
        tag: 'iq',
        attrs: {
            id: suki.generateMessageTag(),
            type: 'get',
            to: '@s.whatsapp.net',
            xmlns: 'w:mex',
        },
        content: [{
            tag: 'query',
            attrs: { query_id: UPDATE_GROUP_PROPERTY_QUERY_ID },
            content: Buffer.from(JSON.stringify({
                variables: { group_id: groupJid, update },
            })),
        }],
    });
    const node = result.content?.find((child) => child.tag === 'result');
    const body = node?.content?.toString('latin1') ?? '';
    return body.includes(groupJid) && body.includes('ACTIVE');
}
