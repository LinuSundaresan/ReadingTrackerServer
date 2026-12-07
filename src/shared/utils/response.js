/**
 * Format a Date or timestamp into an ISO-8601 UTC string.
 * @param {Date | string | number} [value]
 * @returns {string}
 */
export function toIsoTimestamp(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error('Invalid date provided for ISO timestamp formatting');
  }
  return date.toISOString();
}

/**
 * Build standardized pagination metadata.
 * @param {{ page?: number, limit?: number, total?: number }} params
 */
export function buildPaginationMeta({ page = 1, limit = 20, total = 0 } = {}) {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 20)));
  const safeTotal = Math.max(0, Math.floor(Number(total) || 0));
  const totalPages = safeTotal === 0 ? 0 : Math.ceil(safeTotal / safeLimit);
  const safePage = Math.max(1, Math.floor(Number(page) || 1));

  return {
    page: safePage,
    limit: safeLimit,
    total: safeTotal,
    totalPages,
    hasNextPage: totalPages > 0 && safePage < totalPages,
    hasPrevPage: safePage > 1 && totalPages > 0,
  };
}

/**
 * Send a standardized API success response `{ data, meta }`.
 * @param {import('express').Response} res
 * @param {{ statusCode?: number, data?: unknown, meta?: Record<string, unknown> }} options
 */
export function sendSuccess(res, { statusCode = 200, data = null, meta = {} } = {}) {
  return res.status(statusCode).json({
    data,
    meta: {
      requestId: res.locals.requestId ?? null,
      timestamp: toIsoTimestamp(),
      ...meta,
    },
  });
}
