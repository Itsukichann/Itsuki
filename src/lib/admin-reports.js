/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Member reports to group admins. Baileys 7.2.4 has no API for
 * this; the stanza shapes come from the WA Web Smax modules
 * WASmaxOutGroupsGetReportedMessagesRequest and
 * WASmaxOutGroupsReportMessagesRequest: an iq to the group with
 * xmlns w:g2 carrying a reports node, get for the list and set
 * with a report child naming the message for a new report. The
 * list response parses per
 * WASmaxInGroupsGetReportedMessagesResponseSuccess: report nodes
 * with a message_id attribute and reporter children carrying jid
 * and timestamp attributes, plus optional phone_number and
 * username identity attributes; the iq itself may carry
 * addressing_mode. The response never carries the reported
 * message's content, author, or time, so callers join the
 * message_id against the local store for those.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} groupJid - Group chat JID.
 * @returns {Promise<Array<{messageId: string, reporters: Array<{jid: string, timestamp: number, phoneNumber?: string, username?: string}>}> & {addressingMode?: string}>} Reported messages with their reporters; addressingMode rides on the array when the iq carries it.
 */
export async function fetchAdminReports(suki, groupJid) {
    const result = await suki.query({
        tag: 'iq',
        attrs: {
            id: suki.generateMessageTag(),
            type: 'get',
            to: groupJid,
            xmlns: 'w:g2',
        },
        content: [{ tag: 'reports', attrs: {} }],
    });
    const reportsNode = (result?.content ?? []).find((node) => node?.tag === 'reports');
    const reports = [];
    for (const node of reportsNode?.content ?? []) {
        if (node?.tag !== 'report' || !node.attrs?.message_id) {
            continue;
        }
        const reporters = [];
        for (const child of node.content ?? []) {
            if (child?.tag === 'reporter' && child.attrs?.jid) {
                const reporter = {
                    jid: child.attrs.jid,
                    timestamp: Number(child.attrs.timestamp) || 0,
                };
                if (child.attrs.phone_number) {
                    reporter.phoneNumber = child.attrs.phone_number;
                }
                if (child.attrs.username) {
                    reporter.username = child.attrs.username;
                }
                reporters.push(reporter);
            }
        }
        reports.push({ messageId: node.attrs.message_id, reporters });
    }
    if (result?.attrs?.addressing_mode) {
        reports.addressingMode = result.attrs.addressing_mode;
    }
    return reports;
}

/**
 * Whether member reports to admins are enabled in a group, read
 * from the raw group query Baileys' groupMetadata uses: the
 * group node carries an allow_admin_reports child when on and
 * not_allow_admin_reports when off. Baileys 7.2.4 does not map
 * either into its metadata, so the node is read directly.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} groupJid - Group chat JID.
 * @returns {Promise<boolean | undefined>} True when enabled, false when disabled, undefined when the response carries neither tag.
 */
export async function adminReportsEnabled(suki, groupJid) {
    const result = await suki.query({
        tag: 'iq',
        attrs: {
            id: suki.generateMessageTag(),
            type: 'get',
            to: groupJid,
            xmlns: 'w:g2',
        },
        content: [{ tag: 'query', attrs: { request: 'interactive' } }],
    });
    const group = (result?.content ?? []).find((node) => node?.tag === 'group');
    const tags = (group?.content ?? []).map((node) => node?.tag);
    if (tags.includes('allow_admin_reports')) {
        return true;
    }
    if (tags.includes('not_allow_admin_reports')) {
        return false;
    }
    return undefined;
}

/**
 * Whether a query failure is the server refusing because admin
 * reports are off. Live-observed answers are 403 Forbidden and
 * 400 Bad Request, depending on the operation, so both map to
 * the same not-active message. Callers only apply this when
 * adminReportsEnabled did not prove the feature is on, so a
 * genuine malformed-request failure while enabled still throws.
 *
 * @param {unknown} error - Thrown query error.
 * @returns {boolean} True for a 400/403 refusal.
 */
export function isAdminReportsRefusedError(error) {
    const statusCode = error?.output?.statusCode ?? error?.statusCode;
    const message = typeof error === 'string' ? error : error?.message ?? '';
    return statusCode === 400
        || statusCode === 403
        || /bad[ -]?request|forbidden/i.test(message);
}

/**
 * Report one group message to the group admins.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} groupJid - Group chat JID.
 * @param {string} messageId - Stanza id of the reported message.
 * @returns {Promise<void>} Resolves once the server accepts the report.
 */
export async function reportMessageToAdmins(suki, groupJid, messageId) {
    await suki.query({
        tag: 'iq',
        attrs: {
            id: suki.generateMessageTag(),
            type: 'set',
            to: groupJid,
            xmlns: 'w:g2',
        },
        content: [{
            tag: 'reports',
            attrs: {},
            content: [{ tag: 'report', attrs: { message_id: messageId } }],
        }],
    });
}
