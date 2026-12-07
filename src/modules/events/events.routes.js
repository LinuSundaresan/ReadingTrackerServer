import { Router } from 'express';
import { createEventsController } from './events.controller.js';
import { createEventsService } from './events.service.js';

export function createEventsRoutes({ authMiddleware }) {
  const router = Router();
  const service = createEventsService();
  const controller = createEventsController(service);

  const { requireAuth, optionalAuth, requireTrustedOrigin } = authMiddleware;

  router.get('/events', optionalAuth, controller.listEvents);
  router.post('/events', requireAuth, requireTrustedOrigin, controller.createEvent);
  router.get('/events/:id', optionalAuth, controller.getEventById);
  router.patch('/events/:id', requireAuth, requireTrustedOrigin, controller.updateEvent);
  router.delete('/events/:id', requireAuth, requireTrustedOrigin, controller.deleteOrCancelEvent);
  router.post(
    '/events/:id/cancel',
    requireAuth,
    requireTrustedOrigin,
    controller.deleteOrCancelEvent,
  );

  router.post('/events/:id/join', requireAuth, requireTrustedOrigin, controller.joinEvent);
  router.post('/events/:id/leave', requireAuth, requireTrustedOrigin, controller.leaveEvent);
  router.patch(
    '/events/:id/participation',
    requireAuth,
    requireTrustedOrigin,
    controller.updateParticipation,
  );

  router.get('/events/:id/progress', requireAuth, controller.getEventProgress);
  router.get('/events/:id/leaderboard', optionalAuth, controller.getEventLeaderboard);

  return router;
}
