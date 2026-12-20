/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import crypto from 'node:crypto';
import {
    Curve,
    encodeSignedDeviceIdentity,
    encodeWAMessage,
    generateMessageIDV2,
    isHostedLidUser,
    isHostedPnUser,
    jidDecode,
    normalizeMessageContent,
} from '@whiskeysockets/baileys';
import {
    getMessageReportingToken,
    shouldIncludeReportingToken,
} from '@whiskeysockets/baileys/lib/Utils/reporting-utils.js';
import { cutoffForJids } from './identity-cutoff.js';

function encodeVarint(value) {
    const bytes = [];
    let rest = value;
    while (rest >= 128) {
        bytes.push((rest & 127) | 128);
        rest >>>= 7;
    }
    bytes.push(rest);
    return Buffer.from(bytes);
}

function varintField(tag, value) {
    return Buffer.concat([Buffer.from([tag]), encodeVarint(value)]);
}

function bytesField(tag, bytes) {
    return Buffer.concat([Buffer.from([tag]), encodeVarint(bytes.length), bytes]);
}

function messageKey(chainSeed) {
    const key = crypto.createHmac('sha256', chainSeed).update(Buffer.from([1])).digest();
    const prk = crypto.createHmac('sha256', Buffer.alloc(32)).update(key).digest();
    const info = Buffer.from('WhisperGroup');
    const t1 = crypto.createHmac('sha256', prk)
        .update(Buffer.concat([info, Buffer.from([1])])).digest();
    const t2 = crypto.createHmac('sha256', prk)
        .update(Buffer.concat([t1, info, Buffer.from([2])])).digest();
    const okm = Buffer.concat([t1, t2]);
    return { iv: okm.subarray(0, 16), cipherKey: okm.subarray(16, 48) };
}

function mediaType(message) {
    if (message.albumMessage) return 'collection';
    if (message.imageMessage) return 'image';
    if (message.videoMessage) return message.videoMessage.gifPlayback ? 'gif' : 'video';
    if (message.audioMessage) return message.audioMessage.ptt ? 'ptt' : 'audio';
    if (message.contactMessage) return 'vcard';
    if (message.documentMessage) return 'document';
    if (message.contactsArrayMessage) return 'contact_array';
    if (message.liveLocationMessage) return 'livelocation';
    if (message.stickerPackMessage || message.audioStickerPackMessage) return 'sticker_pack';
    if (message.stickerMessage) return 'sticker';
    if (message.listMessage) return 'list';
    if (message.listResponseMessage) return 'list_response';
    if (message.buttonsResponseMessage) return 'buttons_response';
    if (message.orderMessage) return 'order';
    if (message.productMessage) return 'product';
    if (message.interactiveResponseMessage) return 'native_flow_response';
    if (message.groupInviteMessage) return 'url';
    if (message.messageHistoryBundle) return 'group_history';
    return '';
}

function messageType(message) {
    const normalized = normalizeMessageContent(message);
    if (!normalized) return 'text';
    if (normalized.reactionMessage || normalized.encReactionMessage) return 'reaction';
    if (normalized.pollCreationMessage
        || normalized.pollCreationMessageV2
        || normalized.pollCreationMessageV3
        || normalized.pollCreationMessageV5
        || normalized.pollCreationMessageV6
        || normalized.pollUpdateMessage) return 'poll';
    if (normalized.eventMessage) return 'event';
    if (mediaType(normalized) !== '') return 'media';
    return 'text';
}

function identityKey(jid) {
    const decoded = jidDecode(jid);
    if (!decoded) return null;
    return {
        server: decoded.server,
        user: decoded.user,
        device: jid.includes(':') ? (decoded.device ?? 0) : null,
    };
}

async function expandIdentities(suki, jids, participants) {
    const identities = [];
    const seen = new Set();
    const add = (jid, device) => {
        const identity = identityKey(jid);
        if (!identity) return;
        if (device !== undefined) identity.device = device;
        const key = `${identity.server}|${identity.user}|${identity.device}`;
        if (!seen.has(key)) {
            seen.add(key);
            identities.push(identity);
        }
    };
    for (const jid of jids) {
        if (!jid) continue;
        const identity = identityKey(jid);
        if (!identity) continue;
        add(jid);
        const mapping = suki.signalRepository?.lidMapping;
        try {
            if (identity.server === 's.whatsapp.net') {
                add(await mapping?.getLIDForPN(jid), identity.device);
            } else if (identity.server === 'lid') {
                add(await mapping?.getPNForLID(jid), identity.device);
            }
        } catch {
            // Participant fields below still cover the pairing.
        }
        for (const participant of participants) {
            const fields = [participant.id, participant.lid, participant.phoneNumber];
            const matched = fields.some((field) => {
                const fieldIdentity = field ? identityKey(field) : null;
                return fieldIdentity
                    && fieldIdentity.server === identity.server
                    && fieldIdentity.user === identity.user;
            });
            if (matched) {
                for (const field of fields) {
                    if (field) add(field, identity.device);
                }
            }
        }
    }
    return identities;
}

function matchesIdentity(jid, identities) {
    const decoded = jidDecode(jid);
    if (!decoded) return false;
    const device = decoded.device ?? 0;
    return identities.some((identity) => identity.server === decoded.server
        && identity.user === decoded.user
        && (identity.device === null || identity.device === device));
}

/**
 * Send a group or status message whose sender key reaches only the
 * chosen recipients. Everyone else in the group still receives the
 * stanza, but without the key the content stays unreadable and the
 * decrypt failure is hidden. A fresh sender key is made per message,
 * which is what makes the selection possible. Direct chats and
 * newsletters do not use sender keys, so they stay on the ordinary
 * relay path.
 *
 * @param {object} suki - Connected Baileys socket.
 * @param {string} jid - Group JID, or `status@broadcast`.
 * @param {object} message - Proto message content, e.g. from `generateWAMessageFromContent`.
 * @param {object} [opts] - Selection and stanza options.
 * @param {string[]} [opts.include] - Only these users (PN or LID, optionally with device) receive the key.
 * @param {string[]} [opts.exclude] - Everyone except these users receives the key. Ignored when `include` is given.
 * @param {boolean} [opts.includeSelf] - Give the bot's own devices the key too; default true.
 * @param {string[]} [opts.statusJidList] - Status audience, for `status@broadcast`.
 * @param {object} [opts.store] - Bot store; explicit include targets under identity cutoff are refused.
 * @param {string} [opts.messageId] - Message id to use instead of a generated one.
 * @param {object} [opts.additionalAttributes] - Extra stanza attributes.
 * @param {object[]} [opts.additionalNodes] - Extra stanza child nodes.
 * @returns {Promise<{ id: string, recipients: string[] }>} Sent message id and the devices that received the key.
 */
export async function sendSelectiveGroupMessage(suki, jid, message, opts = {}) {
    const isStatus = jid === 'status@broadcast';
    if (!isStatus && !jid.endsWith('@g.us')) {
        throw new Error('Pesan selektif hanya untuk grup dan status.');
    }
    const {
        include,
        exclude = [],
        includeSelf = true,
        statusJidList = [],
        additionalAttributes = {},
        additionalNodes = [],
    } = opts;
    const messageId = opts.messageId || generateMessageIDV2(suki.user.id);

    if (opts.store && Array.isArray(include) && include.length > 0) {
        const forms = [...include];
        for (const target of include) {
            const mapping = suki.signalRepository?.lidMapping;
            const alternate = target.endsWith('@lid')
                ? await mapping?.getPNForLID?.(target).catch(() => null)
                : await mapping?.getLIDForPN?.(target).catch(() => null);
            if (alternate) {
                forms.push(alternate);
            }
        }
        const cutoff = cutoffForJids(opts.store, forms);
        if (cutoff.length > 0) {
            throw new Error(`Identity ${cutoff[0].id} berubah dari pin dan kena cutoff; verifikasi dulu, lalu owner terima dengan .idpin accept.`);
        }
    }

    const metadata = isStatus ? null : await suki.groupMetadata(jid);
    const participants = metadata?.participants ?? [];
    const audience = isStatus
        ? statusJidList
        : participants.map((participant) => participant.id);
    const devices = await suki.getUSyncDevices(audience, true, false);

    const includeIdentities = include
        ? await expandIdentities(suki, include, participants)
        : null;
    const excludeIdentities = include
        ? []
        : await expandIdentities(suki, exclude, participants);
    const selfIdentities = includeSelf
        ? (await expandIdentities(suki, [suki.user.id, suki.user.lid], participants))
            .map((identity) => ({ ...identity, device: null }))
        : [];

    const recipients = devices
        .map((device) => device.jid)
        .filter((deviceJid) => !isHostedLidUser(deviceJid)
            && !isHostedPnUser(deviceJid)
            && jidDecode(deviceJid)?.device !== 99)
        .filter((deviceJid) => {
            if (matchesIdentity(deviceJid, selfIdentities)) return true;
            return includeIdentities
                ? matchesIdentity(deviceJid, includeIdentities)
                : !matchesIdentity(deviceJid, excludeIdentities);
        });
    if (recipients.length === 0) {
        throw new Error('Tidak ada penerima yang cocok untuk pesan selektif.');
    }

    if (!message.messageContextInfo) message.messageContextInfo = {};
    if (!Buffer.isBuffer(message.messageContextInfo.messageSecret)
        || message.messageContextInfo.messageSecret.length !== 32) {
        message.messageContextInfo.messageSecret = crypto.randomBytes(32);
    }
    const patched = suki.patchMessageBeforeSending
        ? await suki.patchMessageBeforeSending(message)
        : message;
    if (Array.isArray(patched)) {
        throw new Error('Patch per penerima tidak didukung untuk pesan selektif.');
    }

    const chainSeed = crypto.randomBytes(32);
    const signing = Curve.generateKeyPair();
    const keyId = crypto.randomBytes(4).readUInt32BE(0) & 0x7fffffff;
    const { iv, cipherKey } = messageKey(chainSeed);
    const cipher = crypto.createCipheriv('aes-256-cbc', cipherKey, iv);
    const ciphertext = Buffer.concat([
        cipher.update(encodeWAMessage(patched)),
        cipher.final(),
    ]);
    const skmsgBody = Buffer.concat([
        varintField(0x08, keyId),
        varintField(0x10, 0),
        bytesField(0x1a, ciphertext),
    ]);
    const skmsg = Buffer.concat([
        Buffer.from([0x33]),
        skmsgBody,
        Buffer.from(Curve.sign(
            Buffer.from(signing.private),
            Buffer.concat([Buffer.from([0x33]), skmsgBody]),
        )),
    ]);
    const skdm = Buffer.concat([
        Buffer.from([0x33]),
        varintField(0x08, keyId),
        varintField(0x10, 0),
        bytesField(0x1a, chainSeed),
        bytesField(0x22, Buffer.concat([Buffer.from([5]), Buffer.from(signing.public)])),
    ]);

    await suki.assertSessions(recipients);
    const { nodes, shouldIncludeDeviceIdentity } = await suki.createParticipantNodes(
        recipients,
        {
            senderKeyDistributionMessage: {
                groupId: jid,
                axolotlSenderKeyDistributionMessage: skdm,
            },
        },
    );

    const normalized = normalizeMessageContent(patched);
    const encAttrs = { v: '2', type: 'skmsg', 'decrypt-fail': 'hide' };
    const type = normalized ? mediaType(normalized) : '';
    if (type) encAttrs.mediatype = type;

    const attrs = {
        id: messageId,
        to: jid,
        type: messageType(patched),
        ...additionalAttributes,
    };
    if (!isStatus) {
        attrs.addressing_mode = metadata.addressingMode || 'lid';
        if (metadata.ephemeralDuration > 0 && !attrs.expiration) {
            attrs.expiration = String(metadata.ephemeralDuration);
        }
    }

    const content = [
        { tag: 'participants', attrs: {}, content: nodes },
        { tag: 'enc', attrs: encAttrs, content: skmsg },
    ];
    if (shouldIncludeDeviceIdentity) {
        content.push({
            tag: 'device-identity',
            attrs: {},
            content: encodeSignedDeviceIdentity(suki.authState.creds.account, true),
        });
    }
    if (!isStatus && shouldIncludeReportingToken(patched)) {
        try {
            const reportingNode = await getMessageReportingToken(
                encodeWAMessage(patched),
                patched,
                { id: messageId, fromMe: true, remoteJid: jid },
            );
            if (reportingNode) content.push(reportingNode);
        } catch {
            // A missing reporting token must not block the message.
        }
    }
    content.push(...additionalNodes);

    await suki.sendNode({ tag: 'message', attrs, content });
    return { id: messageId, recipients };
}
