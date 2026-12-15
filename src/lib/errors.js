/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

/**
 * Error carrying a machine-readable code alongside the message.
 */
export class BotError extends Error {
    /**
     * @param {string} code - Stable identifier for the failure kind.
     * @param {string} message - Human-readable description.
     * @param {{ cause?: unknown }} [options] - Wrapped underlying error.
     */
    constructor(code, message, options = {}) {
        super(message, { cause: options.cause });
        this.name = 'BotError';
        this.code = code;
    }
}

/**
 * Log a caught error loudly with the context that identifies where
 * it came from. Logging is the only side effect: the error is never
 * rethrown and no message is sent. Callers that must also reach the
 * owner pair this with the notifier's `notifyError`.
 *
 * @param {import('pino').Logger} logger - Logger to write to.
 * @param {string} message - Log line describing the failure.
 * @param {object} context - Module and detail identifying the source; never carries `err`.
 * @param {unknown} error - The caught error.
 */
export function reportError(logger, message, context, error) {
    logger.error({ err: error, ...context }, message);
}
