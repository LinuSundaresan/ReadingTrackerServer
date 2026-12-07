import pino from 'pino';

/**
 * Create a structured Pino logger with sensitive field redaction.
 * @param {string} level
 */
export function createLogger(level = 'info') {
  return pino({
    level,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
        '*.password',
        '*.passwordHash',
        '*.token',
        '*.accessToken',
        '*.refreshToken',
        '*.resetToken',
        '*.verificationToken',
      ],
      remove: true,
    },
  });
}
