import { ZodError } from 'zod';
import { AppError } from '../utils/errors.js';

/**
 * Handle unmatched routes with standardized 404 payload.
 */
export function notFoundHandler(req, _res, next) {
  next(
    new AppError(404, 'NOT_FOUND', `Route ${req.method} ${req.originalUrl} was not found.`),
  );
}

/**
 * Global Express error handler returning `{ error: { code, message, details, requestId } }`.
 */
export function createErrorHandler({ includeDetails = false } = {}) {
  return (err, req, res, _next) => {
    const requestId = res.locals.requestId ?? req.id ?? null;

    let statusCode = 500;
    let code = 'INTERNAL_SERVER_ERROR';
    let message = 'An unexpected error occurred.';
    let details = [];

    if (err instanceof AppError) {
      statusCode = err.statusCode;
      code = err.code;
      message = err.message;
      details = err.details ?? [];
    } else if (err instanceof ZodError) {
      statusCode = 400;
      code = 'VALIDATION_ERROR';
      message = 'Request validation failed.';
      details = err.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
    } else if (err?.type === 'entity.too.large') {
      statusCode = 413;
      code = 'PAYLOAD_TOO_LARGE';
      message = 'Request payload exceeds the allowed size limit.';
    } else if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      statusCode = 400;
      code = 'INVALID_JSON';
      message = 'Malformed JSON in request body.';
    } else if (includeDetails && err?.message) {
      details = [{ reason: err.message }];
    }

    if (statusCode >= 500 && req.log) {
      req.log.error({ err, requestId }, 'Unhandled server error');
    }

    res.status(statusCode).json({
      error: {
        code,
        message,
        details,
        requestId,
      },
    });
  };
}
