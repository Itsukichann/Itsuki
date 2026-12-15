/**
 * Itsuki WhatsApp Bot
 * Made by Itsukichann
 * https://github.com/Itsukichann/Itsuki
 */

import pino from 'pino';

/**
 * Create the process logger.
 *
 * @param {string} [level='info'] - pino log level.
 * @returns {import('pino').Logger} The configured logger.
 */
export function createLogger(level = 'info') {
    return pino({
        level,
        transport: {
            target: 'pino-pretty',
            options: {
                colorize: true,
                translateTime: 'SYS:yyyy-mm-dd HH:MM:ss',
                ignore: 'pid,hostname',
                singleLine: false,
            },
        },
    });
}
