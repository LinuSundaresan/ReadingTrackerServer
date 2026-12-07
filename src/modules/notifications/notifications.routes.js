import { Router } from 'express';
import { createNotificationsController } from './notifications.controller.js';

export function createNotificationsRoutes({ authMiddleware, notificationsService }) {
  const router = Router();
  const controller = createNotificationsController(notificationsService);
  const { requireAuth, requireTrustedOrigin } = authMiddleware;

  router.get('/notifications', requireAuth, controller.listNotifications);
  router.post(
    '/notifications/dispatch',
    requireAuth,
    requireTrustedOrigin,
    controller.dispatchMyReminders,
  );
  router.patch(
    '/notifications/:id/read',
    requireAuth,
    requireTrustedOrigin,
    controller.markRead,
  );
  router.post(
    '/notifications/read-all',
    requireAuth,
    requireTrustedOrigin,
    controller.markAllRead,
  );

  router.get('/devices', requireAuth, controller.listDevices);
  router.post('/devices', requireAuth, requireTrustedOrigin, controller.registerDevice);
  router.delete('/devices/:id', requireAuth, requireTrustedOrigin, controller.removeDevice);

  router.get('/me/notification-preferences', requireAuth, controller.getPreferences);
  router.patch(
    '/me/notification-preferences',
    requireAuth,
    requireTrustedOrigin,
    controller.updatePreferences,
  );

  return router;
}
