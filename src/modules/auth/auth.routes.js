import { Router } from 'express';
import { createRateLimiter } from '../../shared/middleware/rateLimit.js';
import { validateRequest } from '../../shared/middleware/validate.js';
import { createAuthController } from './auth.controller.js';
import { createAuthService } from './auth.service.js';
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from './auth.validation.js';

export function createAuthRoutes({ envConfig, mailAdapter, authMiddleware }) {
  const router = Router();
  const authService = createAuthService({ envConfig, mailAdapter });
  const controller = createAuthController({ authService, envConfig });

  const sensitiveAuthLimiter = createRateLimiter({
    windowMs: envConfig.RATE_LIMIT_WINDOW_MS,
    max: envConfig.AUTH_RATE_LIMIT_MAX,
  });

  router.post(
    '/register',
    sensitiveAuthLimiter,
    authMiddleware.requireTrustedOrigin,
    validateRequest({ body: registerSchema }),
    controller.register,
  );
  router.post(
    '/login',
    sensitiveAuthLimiter,
    authMiddleware.requireTrustedOrigin,
    validateRequest({ body: loginSchema }),
    controller.login,
  );
  router.post(
    '/refresh',
    sensitiveAuthLimiter,
    authMiddleware.requireTrustedOrigin,
    controller.refresh,
  );
  router.post(
    '/logout',
    authMiddleware.requireTrustedOrigin,
    controller.logout,
  );
  router.post(
    '/forgot-password',
    sensitiveAuthLimiter,
    authMiddleware.requireTrustedOrigin,
    validateRequest({ body: forgotPasswordSchema }),
    controller.forgotPassword,
  );
  router.post(
    '/reset-password',
    sensitiveAuthLimiter,
    authMiddleware.requireTrustedOrigin,
    validateRequest({ body: resetPasswordSchema }),
    controller.resetPassword,
  );
  router.post(
    '/verify-email',
    sensitiveAuthLimiter,
    authMiddleware.requireTrustedOrigin,
    validateRequest({ body: verifyEmailSchema }),
    controller.verifyEmail,
  );

  return router;
}
