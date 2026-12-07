import cors from 'cors';
import { AppError } from '../utils/errors.js';

/**
 * Build CORS middleware enforcing an exact origin allowlist.
 * @param {string[]} allowedOrigins
 */
export function createCorsMiddleware(allowedOrigins = []) {
  const allowlist = new Set(allowedOrigins);

  return cors({
    origin(origin, callback) {
      if (!origin || allowlist.has(origin)) {
        callback(null, true);
        return;
      }

      callback(
        new AppError(403, 'CORS_ORIGIN_DENIED', 'Origin is not allowed by CORS policy.', [
          { origin },
        ]),
      );
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 600,
  });
}
