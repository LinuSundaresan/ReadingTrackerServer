import rateLimit from 'express-rate-limit';

/**
 * Create API rate limiting middleware returning standardized errors on limit exceeded.
 * @param {{ windowMs: number, max: number }} options
 */
export function createRateLimiter({ windowMs, max, keyGenerator } = {}) {
  return rateLimit({
    windowMs,
    limit: max,
    ...(keyGenerator ? { keyGenerator } : {}),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler(req, res) {
      res.status(429).json({
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many requests. Please try again later.',
          details: [],
          requestId: res.locals.requestId ?? req.id ?? null,
        },
      });
    },
  });
}
