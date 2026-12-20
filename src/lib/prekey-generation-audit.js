/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Pre-key generation audit, read-only. Baileys 7.2.4 generates
 * and uploads one-time pre-keys itself (uploadPreKeys, refilled
 * on PreKeyLow) and prekey-health.js already surfaces the server
 * count and digest; neither audits the local generation counters
 * in creds. This reads only ids and counters: nextPreKeyId,
 * firstUnuploadedPreKeyId, and the signed pre-key id. The gap
 * between the counters is the generated-but-unuploaded backlog;
 * counter regressions or a signed id ahead of generation are
 * flagged. No key is generated, uploaded, rotated, or read.
 */

function counter(value) {
    const number = Number(value);
    return Number.isInteger(number) && number >= 0 ? number : undefined;
}

/**
 * Audit the generation counters in one creds object. Pure.
 *
 * @param {object} creds - Baileys auth creds.
 * @param {object} [opts]
 * @param {object} [opts.previous] - Earlier audit for a generation rate.
 * @param {number} [opts.serverCount] - Server-side pre-key count, when known.
 * @param {number} [opts.now] - Epoch ms.
 * @returns {object} Counters, backlog, anomalies, optional rate.
 */
export function auditPreKeyGeneration(creds, opts = {}) {
    const now = opts.now ?? Date.now();
    const nextPreKeyId = counter(creds?.nextPreKeyId);
    const firstUnuploadedPreKeyId = counter(creds?.firstUnuploadedPreKeyId);
    const signedPreKeyId = counter(creds?.signedPreKey?.keyId);
    const anomalies = [];
    if (nextPreKeyId === undefined) {
        anomalies.push('nextPreKeyId-absent');
    }
    if (firstUnuploadedPreKeyId === undefined) {
        anomalies.push('firstUnuploadedPreKeyId-absent');
    }
    if (signedPreKeyId === undefined) {
        anomalies.push('signedPreKeyId-absent');
    }
    let unuploadedBacklog;
    if (nextPreKeyId !== undefined && firstUnuploadedPreKeyId !== undefined) {
        unuploadedBacklog = nextPreKeyId - firstUnuploadedPreKeyId;
        if (unuploadedBacklog < 0) {
            anomalies.push('firstUnuploaded-ahead-of-next');
        }
    }
    if (signedPreKeyId !== undefined && nextPreKeyId !== undefined
        && signedPreKeyId >= nextPreKeyId && nextPreKeyId > 0) {
        anomalies.push('signedPreKeyId-not-behind-generation');
    }
    if (opts.serverCount !== undefined && unuploadedBacklog !== undefined
        && opts.serverCount === 0 && unuploadedBacklog > 0) {
        anomalies.push('server-empty-with-local-backlog');
    }
    let generatedSincePrevious;
    let generatedPerDay;
    const previous = opts.previous;
    if (previous?.nextPreKeyId !== undefined && nextPreKeyId !== undefined) {
        generatedSincePrevious = nextPreKeyId - previous.nextPreKeyId;
        if (generatedSincePrevious < 0) {
            anomalies.push('generation-counter-regressed');
        }
        const elapsedMs = now - (previous.at ?? now);
        if (elapsedMs > 0 && generatedSincePrevious >= 0) {
            generatedPerDay = generatedSincePrevious / (elapsedMs / 86400000);
        }
    }
    return {
        at: now,
        nextPreKeyId,
        firstUnuploadedPreKeyId,
        signedPreKeyId,
        unuploadedBacklog,
        serverCount: opts.serverCount,
        generatedSincePrevious,
        generatedPerDay,
        anomalies,
        healthy: anomalies.length === 0,
    };
}

/**
 * Audit the live socket's creds. Read-only; the optional server
 * count comes from prekey-health.js, Baileys' own count iq.
 *
 * @param {object} suki - Baileys socket.
 * @param {object} [opts]
 * @param {boolean} [opts.withServerCount] - Also query the server count.
 * @param {object} [opts.previous] - Earlier audit snapshot.
 * @returns {Promise<object>} Audit from auditPreKeyGeneration.
 */
export async function auditSocketPreKeyGeneration(suki, opts = {}) {
    let serverCount;
    if (opts.withServerCount) {
        const { fetchServerPreKeyCount } = await import('./prekey-health.js');
        serverCount = await fetchServerPreKeyCount(suki).catch(() => undefined);
    }
    return auditPreKeyGeneration(suki?.authState?.creds ?? {}, {
        previous: opts.previous,
        serverCount,
    });
}
