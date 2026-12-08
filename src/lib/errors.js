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
