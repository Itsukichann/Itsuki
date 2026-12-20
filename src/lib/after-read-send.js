/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import { getAbProp } from './abprops.js';

/**
 * Guarded after-read text send. WA Web gates this feature in
 * WAWebAfterReadUtils (after_read_sending_enabled,
 * after_read_receiver_enabled, after_read_fallback_duration,
 * and dm_receiver_after_read_allow_values as JSON
 * { timers: [...] }); Baileys 7.2.4 has no after-read send
 * API, but the protococktail proto the bot ships carries
 * ContextInfo.afterReadDuration, and Baileys passes a
 * caller-supplied contextInfo through generateWAMessageContent
 * onto the text message. The exact chat-setting change shape
 * is not proven, so this never touches the chat disappearing
 * setting: it only sends one DM text carrying the proven
 * message carrier, and only after fetching the AB gate first.
 * If sending is not enabled, no allowed timer list is
 * published, the requested timer is outside it, or the loaded
 * proto drops afterReadDuration, nothing is sent.
 */

export const AFTER_READ_AB_PROPS = {
    sendingEnabled: 'after_read_sending_enabled',
    receiverEnabled: 'after_read_receiver_enabled',
    fallbackDuration: 'after_read_fallback_duration',
    receiverAllowValues: 'dm_receiver_after_read_allow_values',
    senderOptions: 'dm_after_read_timer_sender_options_seconds',
};

function isEnabled(value) {
    return value === true || value === 1 || value === '1'
        || (typeof value === 'string' && value.trim().toLowerCase() === 'true');
}

function timerList(values) {
    if (!Array.isArray(values)) {
        return [];
    }
    const timers = values
        .map((value) => Number(value))
        .filter((value) => Number.isInteger(value) && value > 0);
    return [...new Set(timers)].sort((a, b) => a - b);
}

/**
 * Parse an after-read timer list AB value. The receiver allow
 * list is JSON { timers: [...] } in WAWebAfterReadUtils; a
 * bare JSON array is accepted for the sender options prop,
 * whose exact wrapper is not in the mined WA Web modules.
 * Anything else yields no timers, which refuses the send.
 *
 * @param {unknown} value - Raw AB prop value.
 * @returns {number[]} Allowed durations in seconds, ascending.
 */
export function parseAfterReadTimers(value) {
    if (Array.isArray(value)) {
        return timerList(value);
    }
    if (typeof value !== 'string' || !value.trim()) {
        return [];
    }
    try {
        const parsed = JSON.parse(value);
        return timerList(Array.isArray(parsed) ? parsed : parsed?.timers);
    } catch {
        return [];
    }
}

/**
 * Decide whether an after-read send may proceed from fetched
 * AB values. A duration must sit in every published timer
 * list; with no list published at all the send is refused
 * rather than guessed.
 *
 * @param {object} gate - Fetched AB values plus the request.
 * @param {unknown} gate.sendingEnabled - after_read_sending_enabled.
 * @param {unknown} [gate.receiverAllowValues] - Raw receiver allow list.
 * @param {unknown} [gate.senderOptions] - Raw sender options list.
 * @param {unknown} [gate.fallbackDuration] - after_read_fallback_duration.
 * @param {number} [gate.requestedDuration] - Requested seconds.
 * @returns {{ok: boolean, duration: number | undefined, allowed: number[], reasons: string[]}} Verdict.
 */
export function evaluateAfterReadGate(gate) {
    const receiverAllow = parseAfterReadTimers(gate?.receiverAllowValues);
    const senderOptions = parseAfterReadTimers(gate?.senderOptions);
    const lists = [receiverAllow, senderOptions].filter((list) => list.length > 0);
    const allowed = lists.length
        ? lists[0].filter((timer) => lists.every((list) => list.includes(timer)))
        : [];
    const requested = Number(gate?.requestedDuration);
    const fallback = Number(gate?.fallbackDuration);
    const duration = Number.isInteger(requested) && requested > 0
        ? requested
        : Number.isInteger(fallback) && fallback > 0
            ? fallback
            : undefined;
    const reasons = [];
    if (!isEnabled(gate?.sendingEnabled)) {
        reasons.push('after_read_sending_enabled tidak aktif/tidak ada');
    }
    if (lists.length === 0) {
        reasons.push('daftar timer after-read yang diizinkan tidak diterbitkan AB');
    }
    if (duration === undefined) {
        reasons.push('durasi tidak diminta dan fallback AB tidak ada');
    } else if (allowed.length > 0 && !allowed.includes(duration)) {
        reasons.push(`durasi ${duration} detik di luar daftar yang diizinkan`);
    }
    return { ok: reasons.length === 0, duration, allowed, reasons };
}

/**
 * @param {string} text - Message text.
 * @param {number} duration - After-read seconds.
 * @returns {{text: string, contextInfo: {afterReadDuration: number}}} Baileys text content.
 */
export function buildAfterReadTextContent(text, duration) {
    const body = typeof text === 'string' ? text.trim() : '';
    if (!body) {
        throw new Error('teks after-read kosong');
    }
    if (!Number.isInteger(duration) || duration <= 0) {
        throw new Error('durasi after-read harus detik positif');
    }
    return { text: body, contextInfo: { afterReadDuration: duration } };
}

/**
 * Prove the loaded proto really carries
 * ContextInfo.afterReadDuration by round-tripping it; an
 * older proto silently drops unknown fields on encode.
 *
 * @param {object} [proto] - Baileys proto export.
 * @returns {boolean} True when the field survives encode/decode.
 */
export function protoSupportsAfterRead(proto) {
    try {
        const contextInfo = proto?.ContextInfo;
        if (!contextInfo?.encode || !contextInfo?.decode) {
            return false;
        }
        const decoded = contextInfo.decode(
            contextInfo.encode({ afterReadDuration: 60 }).finish(),
        );
        return Number(decoded?.afterReadDuration) === 60;
    } catch {
        return false;
    }
}

function isDmJid(jid) {
    return typeof jid === 'string'
        && (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid'));
}

/**
 * Fetch the AB gate first, then send one DM text carrying
 * contextInfo.afterReadDuration. Refuses, sending nothing,
 * when the gate, the DM target, or the proto check fails.
 *
 * @param {object} options - Send options.
 * @param {object} options.suki - Baileys socket.
 * @param {string} options.chat - Destination DM JID.
 * @param {string} options.text - Message text.
 * @param {number} [options.duration] - Requested seconds.
 * @param {object} [options.proto] - Baileys proto export.
 * @param {Function} [options.readAbProp] - AB reader, for mocks.
 * @returns {Promise<object>} Gate verdict plus sent message id when sent.
 */
export async function sendAfterReadText({ suki, chat, text, duration, proto, readAbProp }) {
    if (!isDmJid(chat)) {
        return { sent: false, reasons: ['after-read hanya untuk DM, bukan grup/channel/broadcast'] };
    }
    if (!protoSupportsAfterRead(proto)) {
        return { sent: false, reasons: ['proto yang termuat tidak membawa ContextInfo.afterReadDuration'] };
    }
    const read = readAbProp ?? ((name) => getAbProp(suki, name));
    const [sendingEnabled, receiverAllowValues, senderOptions, fallbackDuration] =
        await Promise.all([
            read(AFTER_READ_AB_PROPS.sendingEnabled),
            read(AFTER_READ_AB_PROPS.receiverAllowValues),
            read(AFTER_READ_AB_PROPS.senderOptions),
            read(AFTER_READ_AB_PROPS.fallbackDuration),
        ]);
    const gate = evaluateAfterReadGate({
        sendingEnabled,
        receiverAllowValues,
        senderOptions,
        fallbackDuration,
        requestedDuration: duration,
    });
    if (!gate.ok) {
        return { sent: false, ...gate };
    }
    const message = await suki.sendMessage(
        chat,
        buildAfterReadTextContent(text, gate.duration),
    );
    return { sent: true, ...gate, messageId: message?.key?.id };
}

/**
 * Local mock only: AB values and the socket are stubbed, so
 * no message leaves the process.
 *
 * @returns {Promise<object>} Check verdicts.
 */
export async function afterReadMockSelfTest() {
    const calls = [];
    const suki = {
        async sendMessage(chat, content) {
            calls.push({ chat, content });
            return { key: { id: 'MOCK' } };
        },
    };
    const proto = {
        ContextInfo: {
            encode: (value) => ({ finish: () => Buffer.from(JSON.stringify(value)) }),
            decode: (bytes) => JSON.parse(bytes.toString()),
        },
    };
    const droppingProto = {
        ContextInfo: {
            encode: () => ({ finish: () => Buffer.alloc(0) }),
            decode: () => ({}),
        },
    };
    const ab = {
        [AFTER_READ_AB_PROPS.sendingEnabled]: 'true',
        [AFTER_READ_AB_PROPS.receiverAllowValues]: '{"timers":[60,3600]}',
        [AFTER_READ_AB_PROPS.senderOptions]: '[60,86400]',
        [AFTER_READ_AB_PROPS.fallbackDuration]: '60',
    };
    const readAbProp = async (name) => ab[name] ?? null;
    const allowed = await sendAfterReadText({
        suki, chat: '123@s.whatsapp.net', text: 'halo', duration: 60, proto, readAbProp,
    });
    const outsideList = await sendAfterReadText({
        suki, chat: '123@s.whatsapp.net', text: 'halo', duration: 3600, proto, readAbProp,
    });
    const group = await sendAfterReadText({
        suki, chat: '123@g.us', text: 'halo', duration: 60, proto, readAbProp,
    });
    const noProtoField = await sendAfterReadText({
        suki, chat: '123@s.whatsapp.net', text: 'halo', duration: 60,
        proto: droppingProto, readAbProp,
    });
    const gateOff = evaluateAfterReadGate({
        sendingEnabled: 'false',
        receiverAllowValues: '{"timers":[60]}',
        requestedDuration: 60,
    });
    return {
        timersParsed: parseAfterReadTimers('{"timers":[3600,60,60,-1]}').join(',') === '60,3600',
        allowedSent: allowed.sent === true
            && calls.length === 1
            && calls[0].content.contextInfo.afterReadDuration === 60,
        outsideIntersectionRefused: outsideList.sent === false,
        groupRefused: group.sent === false,
        missingProtoFieldRefused: noProtoField.sent === false,
        gateOffRefused: gateOff.ok === false,
        onlyOneMockSend: calls.length === 1,
    };
}
