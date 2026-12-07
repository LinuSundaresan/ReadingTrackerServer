import { AppError } from '../utils/errors.js';

/**
 * Validate request body, query, and/or params with Zod schemas.
 * @param {{ body?: import('zod').ZodTypeAny, query?: import('zod').ZodTypeAny, params?: import('zod').ZodTypeAny }} schemas
 */
export function validateRequest(schemas = {}) {
  return (req, res, next) => {
    const targets = ['params', 'query', 'body'];
    const issues = [];

    for (const target of targets) {
      const schema = schemas[target];
      if (!schema) continue;

      const parsed = schema.safeParse(req[target]);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          issues.push({
            location: target,
            path: issue.path.join('.'),
            message: issue.message,
          });
        }
      } else {
        res.locals.validated = res.locals.validated || {};
        res.locals.validated[target] = parsed.data;
      }
    }

    if (issues.length > 0) {
      next(new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', issues));
      return;
    }

    next();
  };
}
