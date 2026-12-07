import { Router } from 'express';
import { createDiscoveryController } from './discovery.controller.js';
import { createDiscoveryService } from './discovery.service.js';

export function createDiscoveryRoutes({ authMiddleware }) {
  const router = Router();
  const service = createDiscoveryService();
  const controller = createDiscoveryController(service);

  const { requireAuth, optionalAuth, requireTrustedOrigin } = authMiddleware;

  router.get('/discovery/feed', requireAuth, controller.getFeed);
  router.get('/discovery/similar/:bookId', optionalAuth, controller.getSimilarBooks);
  router.get('/discovery/roulette', requireAuth, controller.spinRoulette);
  router.get('/discovery/passport', requireAuth, controller.getReadingPassport);
  router.post(
    '/discovery/exclusions',
    requireAuth,
    requireTrustedOrigin,
    controller.addExclusion,
  );
  router.delete(
    '/discovery/exclusions/:bookId',
    requireAuth,
    requireTrustedOrigin,
    controller.removeExclusion,
  );
  router.patch(
    '/discovery/preferences',
    requireAuth,
    requireTrustedOrigin,
    controller.updatePreferences,
  );

  return router;
}
