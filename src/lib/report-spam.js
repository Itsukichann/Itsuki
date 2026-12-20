/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { proto } from '@whiskeysockets/baileys';

/**
 * Report spam to WhatsApp. Baileys 7.2.4 has no API for this;
 * the stanza shapes come from the WA Web Smax modules
 * WASmaxSpamIndividualReportRPC and WASmaxSpamGroupReportRPC
 * with their mixins (WASmaxOutSpamBaseReportMixin,
 * WASmaxOutSpamMessageMixin, WASmaxOutSpamRawV2Mixin, and the
 * content-type mixins): an iq set to s.whatsapp.net with xmlns
 * spam carrying a spam_list node naming the reported jid and
 * the spam_flow, with one message child per reported message.
 * Each message child carries from/t/id/type attributes (plus
 * participant in groups) and a raw v="2" child holding the
 * message protobuf, exactly as WAWebReportUtils builds it,
 * with the messageSecret stripped like
 * WAWebReportSpamJob.getSpamMessageProtobuf does. The success
 * response may carry a report child with an id attribute
 * (WASmaxInSpamReportIdMixin).
 */

const LOCAL_MESSAGE_TYPES = {
    conversation: 8,
    extendedTextMessage: 8,
    imageMessage: 23,
    instantImageMessage: 73,
    instantVideoMessage: 74,
    videoMessage: 61,
    ptvMessage: 48,
    audioMessage: 1,
    documentMessage: 13,
    stickerMessage: 56,
    locationMessage: 29,
    liveLocationMessage: 29,
    contactMessage: 60,
    contactsArrayMessage: 60,
    pollCreationMessage: 42,
    pollCreationMessageV2: 42,
    pollCreationMessageV3: 42,
    pollCreationMessageV6: 42,
    interactiveMessage: 24,
    listMessage: 27,
    listResponseMessage: 28,
    buttonsMessage: 24,
    buttonsResponseMessage: 6,
    templateMessage: 24,
    eventMessage: 15,
    musicMessage: 72,
    stickerPackMessage: 57,
    audioStickerPackMessage: 57,
    lottieStickerMessage: 56,
    audioStickerMessage: 56,
};

const MEDIA_TYPES = {
    imageMessage: 'image',
    instantImageMessage: 'instant_image',
    instantVideoMessage: 'instant_video',
    videoMessage: 'video',
    ptvMessage: 'ptv',
    audioMessage: 'audio',
    documentMessage: 'document',
    stickerMessage: 'sticker',
    lottieStickerMessage: 'sticker',
    audioStickerMessage: 'sticker',
    stickerPackMessage: 'sticker-pack',
    audioStickerPackMessage: 'sticker-pack',
    locationMessage: 'location',
    liveLocationMessage: 'live_location',
    contactMessage: 'vcard',
    contactsArrayMessage: 'contact_array',
};

/**
 * First content key of a message payload, skipping the
 * context-info sibling.
 *
 * @param {object} content - Message protobuf content.
 * @returns {string | undefined} Content field name.
 */
function contentKeyOf(content) {
    return Object.keys(content ?? {}).find((key) => key !== 'messageContextInfo');
}

/**
 * One reported-message node for the spam_list.
 *
 * @param {object} entry - Reported message.
 * @param {string} entry.from - Chat JID the message came from.
 * @param {string} [entry.participant] - Author JID in a group.
 * @param {string} entry.id - Stanza id of the message.
 * @param {number} entry.timestamp - Message time, seconds.
 * @param {object} [entry.content] - Message protobuf content.
 * @returns {object} Binary node.
 */
function messageNode(entry) {
    const content = entry.content ? { ...entry.content } : undefined;
    if (content?.messageContextInfo) {
        content.messageContextInfo = { ...content.messageContextInfo };
        delete content.messageContextInfo.messageSecret;
        if (Object.keys(content.messageContextInfo).length === 0) {
            delete content.messageContextInfo;
        }
    }
    const key = contentKeyOf(content);
    const isPoll = key?.startsWith('pollCreationMessage');
    const mediaType = key ? MEDIA_TYPES[key] : undefined;
    const attrs = {
        from: entry.from,
        t: String(entry.timestamp),
        id: entry.id,
        type: isPoll ? 'poll' : mediaType ? 'media' : 'text',
    };
    if (entry.participant) {
        attrs.participant = entry.participant;
        attrs.participant_type = 'original_sender';
    }
    const children = [];
    if (isPoll) {
        const poll = content[key];
        children.push({
            tag: 'meta',
            attrs: {
                polltype: 'creation',
                ...(poll?.pollContentType ? { contenttype: 'image' } : {}),
            },
        });
    }
    if (content && key) {
        const localType = key === 'audioMessage' && content.audioMessage?.ptt
            ? 47
            : LOCAL_MESSAGE_TYPES[key];
        children.push({
            tag: 'raw',
            attrs: {
                v: '2',
                ...(mediaType ? { mediatype: mediaType } : {}),
                ...(localType !== undefined ? { local_message_type: String(localType) } : {}),
            },
            content: Buffer.from(proto.Message.encode(content).finish()),
        });
    }
    return { tag: 'message', attrs, ...(children.length ? { content: children } : {}) };
}

/**
 * Build the spam report iq stanza.
 *
 * @param {object} opts - Report options.
 * @param {string} opts.id - Iq stanza id.
 * @param {string} opts.jid - Reported user or group JID.
 * @param {string} [opts.subject] - Group subject, group reports only.
 * @param {string} [opts.spamFlow] - WA Web spam flow name.
 * @param {Array<object>} [opts.messages] - Reported messages.
 * @returns {object} Binary node ready for suki.query.
 */
export function buildSpamReportStanza(opts) {
    const spamListAttrs = {
        jid: opts.jid,
        spam_flow: opts.spamFlow ?? 'message_menu',
    };
    if (opts.subject) {
        spamListAttrs.subject = opts.subject;
    }
    return {
        tag: 'iq',
        attrs: {
            id: opts.id,
            type: 'set',
            to: 's.whatsapp.net',
            xmlns: 'spam',
        },
        content: [{
            tag: 'spam_list',
            attrs: spamListAttrs,
            content: (opts.messages ?? []).map(messageNode),
        }],
    };
}

/**
 * Send a spam report to WhatsApp.
 *
 * @param {object} suki - Baileys socket.
 * @param {object} opts - Report options, see buildSpamReportStanza.
 * @returns {Promise<{reportId: string | undefined}>} Server report id when returned.
 */
export async function reportSpam(suki, opts) {
    const result = await suki.query(buildSpamReportStanza({
        ...opts,
        id: suki.generateMessageTag(),
    }));
    const report = (result?.content ?? []).find((node) => node?.tag === 'report');
    return { reportId: report?.attrs?.id };
}
