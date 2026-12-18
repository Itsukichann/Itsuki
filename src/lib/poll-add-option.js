/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { createCipheriv, hkdfSync, randomBytes } from 'node:crypto';

import { generateWAMessageFromContent } from '@whiskeysockets/baileys';

function varint(value) {
    const bytes = [];
    let remaining = BigInt(value);
    do {
        let byte = Number(remaining & 0x7fn);
        remaining >>= 7n;
        if (remaining > 0n) {
            byte |= 0x80;
        }
        bytes.push(byte);
    } while (remaining > 0n);
    return Buffer.from(bytes);
}

function bytesField(field, value) {
    const body = Buffer.isBuffer(value) ? value : Buffer.from(value);
    return Buffer.concat([varint((field << 3) | 2), varint(body.length), body]);
}

function stringField(field, value) {
    return bytesField(field, Buffer.from(value, 'utf8'));
}

function encodeMessageKey(key) {
    const parts = [];
    if (key.remoteJid) {
        parts.push(stringField(1, key.remoteJid));
    }
    if (key.fromMe) {
        parts.push(Buffer.concat([varint((2 << 3) | 0), varint(1)]));
    }
    if (key.id) {
        parts.push(stringField(3, key.id));
    }
    if (key.participant) {
        parts.push(stringField(4, key.participant));
    }
    return Buffer.concat(parts);
}

/**
 * Send an encrypted poll add-option addon for an existing poll.
 *
 * @param {object} suki - Baileys socket.
 * @param {string} jid - Chat JID containing the poll.
 * @param {object} pollKey - Message key of the poll creation message.
 * @param {Buffer} messageSecret - Poll messageContextInfo.messageSecret.
 * @param {string} originalSender - Poll creator user JID.
 * @param {string} optionName - New option label.
 * @returns {Promise<object>} Sent message.
 */
export async function sendPollAddOption(suki, jid, pollKey, messageSecret, originalSender, optionName) {
    const addonSender = (suki.user?.lid ?? suki.user?.id)?.replace(/:\d+@/, '@');
    let originalSenderJid = originalSender;
    if (originalSender.endsWith('@s.whatsapp.net')) {
        const lid = await suki.signalRepository?.lidMapping?.getLIDForPN(originalSender).catch(() => null);
        if (lid) {
            originalSenderJid = lid;
        }
    }
    if (!addonSender) {
        throw new Error('identitas bot belum diketahui');
    }
    const option = stringField(1, optionName);
    const addOptionMessage = Buffer.concat([
        bytesField(1, encodeMessageKey(pollKey)),
        bytesField(2, option),
    ]);
    const plaintext = bytesField(121, addOptionMessage);
    const info = `${pollKey.id}${originalSenderJid}${addonSender}Poll Add Option`;
    const key = Buffer.from(hkdfSync('sha256', messageSecret, Buffer.alloc(32), Buffer.from(info), 32));
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encPayload = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
    const message = generateWAMessageFromContent(jid, {
        secretEncryptedMessage: {
            targetMessageKey: pollKey,
            secretEncType: 5,
            encPayload,
            encIv: iv,
        },
        messageContextInfo: {
            messageSecret: randomBytes(32),
            messageAssociation: {
                associationType: 20,
                parentMessageKey: pollKey,
            },
        },
    }, { userJid: suki.user.id });
    await suki.relayMessage(jid, message.message, {
        messageId: message.key.id,
        additionalAttributes: { type: 'poll' },
        additionalNodes: [{
            tag: 'meta',
            attrs: { message_association_type: 'poll_add_option', polltype: 'add_option' },
        }],
    });
    return message;
}

function readVarint(buffer, offset) {
    let value = 0n;
    let shift = 0n;
    let index = offset;
    while (index < buffer.length) {
        const byte = buffer[index++];
        value |= BigInt(byte & 0x7f) << shift;
        if (!(byte & 0x80)) {
            return { value, next: index };
        }
        shift += 7n;
    }
    throw new Error('truncated varint');
}

function readFields(buffer) {
    const fields = [];
    let offset = 0;
    while (offset < buffer.length) {
        const tag = readVarint(buffer, offset);
        offset = tag.next;
        const field = Number(tag.value >> 3n);
        const wire = Number(tag.value & 7n);
        if (wire === 0) {
            const item = readVarint(buffer, offset);
            offset = item.next;
            fields.push({ field, value: item.value });
        } else if (wire === 2) {
            const length = readVarint(buffer, offset);
            offset = length.next;
            const end = offset + Number(length.value);
            fields.push({ field, value: buffer.subarray(offset, end) });
            offset = end;
        } else {
            throw new Error(`unsupported wire type ${wire}`);
        }
    }
    return fields;
}

function plainUserJid(jid) {
    return typeof jid === 'string' ? jid.replace(/:\d+@/, '@') : undefined;
}

async function jidForms(suki, store, jid) {
    const plain = plainUserJid(jid);
    const forms = new Set(plain ? [plain] : []);
    if (!plain) {
        return [...forms];
    }
    try {
        const alternate = plain.endsWith('@lid')
            ? store?.getPNForLID?.(plain) ?? await suki?.signalRepository?.lidMapping?.getPNForLID?.(plain)
            : store?.getLIDForPN?.(plain) ?? await suki?.signalRepository?.lidMapping?.getLIDForPN?.(plain);
        if (alternate) {
            forms.add(plainUserJid(alternate));
        }
    } catch {
        // The stored form alone may still decrypt.
    }
    return [...forms];
}

function secretBytes(secret) {
    if (secret instanceof Uint8Array) {
        return Buffer.from(secret);
    }
    if (typeof secret === 'string') {
        return Buffer.from(secret, 'base64');
    }
    if (secret?.type === 'Buffer' && Array.isArray(secret.data)) {
        return Buffer.from(secret.data);
    }
    return undefined;
}

/**
 * Decrypt a received poll add-option addon (secretEncType 5).
 * Baileys decrypts it internally but maps no event for it, so the
 * bot decrypts the envelope itself with the stored poll secret,
 * trying LID/PN forms of both senders like WA Web.
 *
 * @param {object} suki - Baileys socket.
 * @param {object} store - Store handle.
 * @param {object} message - Incoming WAMessage carrying secretEncryptedMessage.
 * @returns {Promise<{optionName: string, targetKey: object} | undefined>} Added option, or undefined when undecryptable.
 */
export async function decryptPollAddOption(suki, store, message) {
    const envelope = message?.message?.secretEncryptedMessage;
    if (Number(envelope?.secretEncType) !== 5 || !envelope.targetMessageKey?.id) {
        return undefined;
    }
    const targetKey = envelope.targetMessageKey;
    const parent = store?.getMessage?.(targetKey)
        ?? store?.getMessage?.({ ...targetKey, fromMe: !(targetKey.fromMe === true) });
    const secret = secretBytes(parent?.messageContextInfo?.messageSecret);
    if (!secret || secret.length !== 32) {
        return undefined;
    }
    const originalAuthor = targetKey.fromMe === true
        ? suki?.user?.lid ?? suki?.user?.id
        : targetKey.participant || targetKey.remoteJid;
    const addonAuthor = message.key?.fromMe === true
        ? suki?.user?.lid ?? suki?.user?.id
        : message.key?.participant || message.key?.remoteJid;
    const [originalForms, addonForms] = await Promise.all([
        jidForms(suki, store, originalAuthor),
        jidForms(suki, store, addonAuthor),
    ]);
    if (targetKey.fromMe === true && suki?.user?.id) {
        originalForms.push(plainUserJid(suki.user.id));
    }
    if (message.key?.fromMe === true && suki?.user?.id) {
        addonForms.push(plainUserJid(suki.user.id));
    }
    const { createDecipheriv } = await import('node:crypto');
    for (const originalSender of [...new Set(originalForms)]) {
        for (const addonSender of [...new Set(addonForms)]) {
            try {
                const info = `${targetKey.id}${originalSender}${addonSender}Poll Add Option`;
                const key = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(32), Buffer.from(info), 32));
                const payload = Buffer.from(envelope.encPayload);
                const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.encIv));
                decipher.setAuthTag(payload.subarray(payload.length - 16));
                const plaintext = Buffer.concat([
                    decipher.update(payload.subarray(0, payload.length - 16)),
                    decipher.final(),
                ]);
                for (const outer of readFields(plaintext)) {
                    if (outer.field !== 121 || !Buffer.isBuffer(outer.value)) {
                        continue;
                    }
                    for (const inner of readFields(outer.value)) {
                        if (inner.field !== 2 || !Buffer.isBuffer(inner.value)) {
                            continue;
                        }
                        for (const option of readFields(inner.value)) {
                            if (option.field === 1 && Buffer.isBuffer(option.value)) {
                                return { optionName: option.value.toString('utf8'), targetKey };
                            }
                        }
                    }
                }
                return undefined;
            } catch {
                // Wrong JID form; try the next pair.
            }
        }
    }
    return undefined;
}
