import jwt from 'jsonwebtoken';
import { User, sanitizeUser } from '../../modules/users/user.model.js';
import { AppError } from '../utils/errors.js';

/**
 * Extract origin from Origin or Referer header.
 * @param {import('express').Request} req
 */
function extractRequestOrigin(req) {
  const originHeader = req.get('origin');
  if (originHeader) return originHeader;

  const refererHeader = req.get('referer');
  if (!refererHeader) return null;

  try {
    return new URL(refererHeader).origin;
  } catch {
    return 'INVALID_REFERER';
  }
}

/**
 * Create authentication, role, ownership, and CSRF/origin middlewares.
 * @param {import('../../config/env.js').env} envConfig
 */
export function createAuthMiddleware(envConfig) {
  const allowedOrigins = new Set(envConfig.corsOrigins);

  async function requireAuth(req, _res, next) {
    const authHeader = req.get('authorization') || '';
    if (!authHeader.startsWith('Bearer ')) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication token is required.'));
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication token is required.'));
      return;
    }

    try {
      const payload = jwt.verify(token, envConfig.jwtAccessSecret, {
        algorithms: ['HS256'],
      });

      const user = await User.findById(payload.sub);
      if (!user || user.deletedAt) {
        next(new AppError(401, 'UNAUTHORIZED', 'Authenticated user no longer exists.'));
        return;
      }

      if (user.accountRestriction?.status === 'suspended') {
        const until = user.accountRestriction.restrictedUntil;
        if (!until || new Date(until).getTime() > Date.now()) {
          next(
            new AppError(
              403,
              'ACCOUNT_SUSPENDED',
              'This account is suspended. Contact support for review.',
            ),
          );
          return;
        }
      }

      req.user = sanitizeUser(user);
      next();
    } catch (error) {
      if (error?.name === 'TokenExpiredError') {
        next(new AppError(401, 'ACCESS_TOKEN_EXPIRED', 'Access token has expired.'));
        return;
      }
      next(new AppError(401, 'INVALID_ACCESS_TOKEN', 'Invalid authentication token.'));
    }
  }

  function requireRole(...allowedRoles) {
    return (req, _res, next) => {
      if (!req.user) {
        next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required.'));
        return;
      }

      if (!allowedRoles.includes(req.user.role)) {
        next(new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action.'));
        return;
      }

      next();
    };
  }

  function requireOwnership(resolveOwnerId) {
    return async (req, _res, next) => {
      if (!req.user) {
        next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required.'));
        return;
      }

      try {
        const ownerId = await resolveOwnerId(req);
        if (ownerId === null || ownerId === undefined) {
          next(new AppError(404, 'NOT_FOUND', 'Requested resource was not found.'));
          return;
        }

        if (String(ownerId) !== String(req.user.id)) {
          next(
            new AppError(403, 'FORBIDDEN', 'You do not have access to this resource.'),
          );
          return;
        }

        next();
      } catch (error) {
        next(error);
      }
    };
  }

  function requireTrustedOrigin(req, _res, next) {
    const requestOrigin = extractRequestOrigin(req);
    if (!requestOrigin) {
      next();
      return;
    }

    if (!allowedOrigins.has(requestOrigin)) {
      next(
        new AppError(403, 'CSRF_ORIGIN_DENIED', 'Request origin is not trusted for cookie session action.'),
      );
      return;
    }

    next();
  }

  async function optionalAuth(req, _res, next) {
    const authHeader = req.get('authorization') || '';
    if (!authHeader.startsWith('Bearer ')) {
      req.user = null;
      next();
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      req.user = null;
      next();
      return;
    }

    try {
      const payload = jwt.verify(token, envConfig.jwtAccessSecret, {
        algorithms: ['HS256'],
      });
      const user = await User.findById(payload.sub);
      req.user = user && !user.deletedAt ? sanitizeUser(user) : null;
    } catch {
      req.user = null;
    }
    next();
  }

  function requireNotRestricted(req, _res, next) {
    const restriction = req.user?.accountRestriction;
    if (restriction && (restriction.status === 'restricted' || restriction.status === 'suspended')) {
      const until = restriction.restrictedUntil;
      if (!until || new Date(until).getTime() > Date.now()) {
        next(
          new AppError(
            403,
            'ACCOUNT_RESTRICTED',
            'Your account is currently restricted from posting community content.',
          ),
        );
        return;
      }
    }
    next();
  }

  return {
    requireAuth,
    optionalAuth,
    requireRole,
    requireOwnership,
    requireTrustedOrigin,
    requireNotRestricted,
  };
}
