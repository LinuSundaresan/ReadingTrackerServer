import { Router } from 'express';
import { validateRequest } from '../../shared/middleware/validate.js';
import { createGoalsController } from './goals.controller.js';
import { createGoalsService } from './goals.service.js';
import {
  createGoalSchema,
  createPlanSchema,
  goalIdParamSchema,
  goalsProgressQuerySchema,
  previewPlanSchema,
  updateGoalSchema,
  updatePlanSchema,
} from './goals.validation.js';

export function createGoalsRoutes({ authMiddleware }) {
  const router = Router();
  const goalsService = createGoalsService();
  const controller = createGoalsController({ goalsService });
  const { requireAuth, requireTrustedOrigin } = authMiddleware;

  // Reading Goals CRUD & Progress (/api/v1/goals)
  router.get(
    '/goals/progress',
    requireAuth,
    validateRequest({ query: goalsProgressQuerySchema }),
    controller.getGoalsProgress,
  );
  router.get(
    '/goals',
    requireAuth,
    validateRequest({ query: goalsProgressQuerySchema }),
    controller.listGoals,
  );
  router.post(
    '/goals',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: createGoalSchema }),
    controller.createGoal,
  );
  router.patch(
    '/goals/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: goalIdParamSchema, body: updateGoalSchema }),
    controller.updateGoal,
  );
  router.delete(
    '/goals/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: goalIdParamSchema }),
    controller.archiveGoal,
  );

  // Smart Reading Planner (/api/v1/reading/plans)
  router.get('/reading/plans', requireAuth, controller.listPlans);
  router.post(
    '/reading/plans/preview',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: previewPlanSchema }),
    controller.previewPlan,
  );
  router.post(
    '/reading/plans',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: createPlanSchema }),
    controller.createPlan,
  );
  router.patch(
    '/reading/plans/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: goalIdParamSchema, body: updatePlanSchema }),
    controller.updatePlan,
  );

  return router;
}
