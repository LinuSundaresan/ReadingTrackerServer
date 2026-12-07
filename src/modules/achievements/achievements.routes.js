import { Router } from 'express';
import { validateRequest } from '../../shared/middleware/validate.js';
import { createAchievementsController } from './achievements.controller.js';
import { createAchievementsService } from './achievements.service.js';
import { xpHistoryQuerySchema } from './achievements.validation.js';

export function createAchievementsRoutes({ authMiddleware }) {
  const router = Router();
  const achievementsService = createAchievementsService();
  const controller = createAchievementsController({ achievementsService });
  const { requireAuth } = authMiddleware;

  router.get('/achievements/me', requireAuth, controller.getMyAchievements);
  router.get(
    '/xp/history',
    requireAuth,
    validateRequest({ query: xpHistoryQuerySchema }),
    controller.getXpHistory,
  );
  router.get('/me/level', requireAuth, controller.getMyLevel);

  return router;
}
