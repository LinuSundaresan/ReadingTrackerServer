import { Router } from 'express';
import { validateRequest } from '../../shared/middleware/validate.js';
import { createStatsController } from './stats.controller.js';
import { createStatsService } from './stats.service.js';
import {
  statsExportQuerySchema,
  statsFilterQuerySchema,
  statsHeatmapQuerySchema,
  statsWrappedQuerySchema,
} from './stats.validation.js';

export function createStatsRoutes({ authMiddleware }) {
  const router = Router();
  const statsService = createStatsService();
  const controller = createStatsController({ statsService });
  const { requireAuth } = authMiddleware;

  router.get(
    '/stats/overview',
    requireAuth,
    validateRequest({ query: statsFilterQuerySchema }),
    controller.getOverview,
  );
  router.get(
    '/stats/daily',
    requireAuth,
    validateRequest({ query: statsFilterQuerySchema }),
    controller.getDaily,
  );
  router.get(
    '/stats/heatmap',
    requireAuth,
    validateRequest({ query: statsHeatmapQuerySchema }),
    controller.getHeatmap,
  );
  router.get(
    '/stats/breakdown',
    requireAuth,
    validateRequest({ query: statsFilterQuerySchema }),
    controller.getBreakdown,
  );
  router.get(
    '/stats/reports',
    requireAuth,
    validateRequest({ query: statsFilterQuerySchema }),
    controller.getReports,
  );
  router.get(
    '/stats/wrapped',
    requireAuth,
    validateRequest({ query: statsWrappedQuerySchema }),
    controller.getWrapped,
  );
  router.get(
    '/stats/export',
    requireAuth,
    validateRequest({ query: statsExportQuerySchema }),
    controller.exportCsv,
  );

  return router;
}
