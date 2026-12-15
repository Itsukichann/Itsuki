/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

const LABEL_AI_QUERY_ID = '27909718265289596';

/**
 * Label a newsletter message as AI content through MEX. The
 * server accepts variables without message_type; including it
 * returns Bad Request.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} newsletterJid - Channel JID ending in @newsletter.
 * @param {string} serverId - Server message id in the channel.
 * @returns {Promise<boolean>} True when the server accepted the label.
 */
export async function labelNewsletterAi(suki, newsletterJid, serverId) {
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
            attrs: { query_id: LABEL_AI_QUERY_ID },
            content: Buffer.from(JSON.stringify({
                variables: {
                    newsletter_id: newsletterJid,
                    server_id: String(serverId),
                },
            })),
        }],
    });
    const node = result.content?.find((child) => child.tag === 'result');
    const body = node?.content?.toString('latin1') ?? '';
    return body.includes(newsletterJid);
}
