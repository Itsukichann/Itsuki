/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Pre-key health for the bot's own Signal identity. Baileys
 * 7.2.4 already exports the primitives (uploadPreKeys,
 * digestKeyBundle, rotateSignedPreKey) and refills on its own
 * when the server sends a PreKeyLow notification, but nothing
 * surfaces the state: the server-side one-time pre-key count
 * query (iq get, xmlns encrypt, count child, the same shape
 * Baileys' internal getAvailablePreKeysOnServer sends) is not
 * exported, and neither is the signed pre-key id. This module
 * reads that count, runs Baileys' digest check, and reports
 * the local key ids from creds. Only ids and counts leave
 * this module, never key material.
 */

export const MIN_PREKEY_COUNT = 5;

/**
 * One-time pre-keys the server still holds for this device.
 *
 * @param {object} suki - Baileys socket.
 * @returns {Promise<number>} Server-side pre-key count.
 */
export async function fetchServerPreKeyCount(suki) {
    const result = await suki.query({
        tag: 'iq',
        attrs: {
            id: suki.generateMessageTag(),
            xmlns: 'encrypt',
            type: 'get',
            to: 's.whatsapp.net',
        },
        content: [{ tag: 'count', attrs: {} }],
    });
    const count = (result?.content ?? []).find((node) => node?.tag === 'count');
    const value = Number(count?.attrs?.value);
    if (!Number.isFinite(value)) {
        throw new Error('encrypt/count returned no count value');
    }
    return value;
}

/**
 * Snapshot of pre-key state: server count, digest check
 * outcome, and local key ids.
 *
 * @param {object} suki - Baileys socket.
 * @returns {Promise<object>} Health snapshot.
 */
export async function preKeyHealth(suki) {
    const creds = suki.authState?.creds ?? {};
    const health = {
        serverCount: undefined,
        countError: undefined,
        digestOk: undefined,
        digestError: undefined,
        signedPreKeyId: creds.signedPreKey?.keyId,
        nextPreKeyId: creds.nextPreKeyId,
        firstUnuploadedPreKeyId: creds.firstUnuploadedPreKeyId,
    };
    try {
        health.serverCount = await fetchServerPreKeyCount(suki);
    } catch (error) {
        health.countError = error?.message ?? String(error);
    }
    try {
        await suki.digestKeyBundle();
        health.digestOk = true;
    } catch (error) {
        health.digestOk = false;
        health.digestError = error?.message ?? String(error);
    }
    return health;
}
