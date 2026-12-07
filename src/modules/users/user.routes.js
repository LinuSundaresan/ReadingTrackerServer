import { Router } from 'express';
import { env as defaultEnv } from '../../config/env.js';
import { validateRequest } from '../../shared/middleware/validate.js';
import {
  createUserAccountLifecycleHandlers,
  handleAdminStatus,
  handleGetMe,
  handleGetMyPreferences,
  handleListMySessions,
  handleRevokeMySession,
  handleSkipMyOnboarding,
  handleUpdateMyPreferences,
} from './user.controller.js';
import { getSessionOwnerId } from './user.service.js';
import {
  deleteAccountSchema,
  sessionIdParamsSchema,
  updatePreferencesSchema,
} from './user.validation.js';

export function createUserRoutes({ authMiddleware, envConfig = defaultEnv }) {
  const router = Router();
  const { requireAuth, requireRole, requireOwnership, requireTrustedOrigin } = authMiddleware;
  const lifecycle = createUserAccountLifecycleHandlers(envConfig);

  router.get('/me', requireAuth, handleGetMe);
  router.get('/me/export', requireAuth, lifecycle.handleExportMyAccount);
  router.delete(
    '/me',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: deleteAccountSchema }),
    lifecycle.handleDeleteMyAccount,
  );

  router.get('/me/preferences', requireAuth, handleGetMyPreferences);
  router.patch(
    '/me/preferences',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: updatePreferencesSchema }),
    handleUpdateMyPreferences,
  );
  router.post(
    '/me/onboarding/skip',
    requireAuth,
    requireTrustedOrigin,
    handleSkipMyOnboarding,
  );

  router.get('/me/sessions', requireAuth, handleListMySessions);
  router.post(
    '/me/sessions/revoke-all',
    requireAuth,
    requireTrustedOrigin,
    lifecycle.handleRevokeAllSessionsAndDevices,
  );
  router.delete(
    '/me/sessions/:sessionId',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: sessionIdParamsSchema }),
    requireOwnership((req) => getSessionOwnerId(req.params.sessionId)),
    handleRevokeMySession,
  );

  router.get('/admin/status', requireAuth, requireRole('admin'), handleAdminStatus);

  return router;
}
