import { Router } from 'express';
import { validateRequest } from '../../shared/middleware/validate.js';
import { createAiController } from './ai.controller.js';
import { createAiService } from './ai.service.js';
import {
  aiDiscussionSchema,
  aiReadingPlanSchema,
  updateAiPreferencesSchema,
} from './ai.validation.js';

export function createAiRoutes({ authMiddleware, aiAdapter, paymentAdapter }) {
  const router = Router();
  const aiService = createAiService({ aiAdapter, paymentAdapter });
  const controller = createAiController(aiService);
  const { requireAuth, requireTrustedOrigin } = authMiddleware;

  router.get('/ai/status', requireAuth, controller.getStatus);
  router.patch(
    '/ai/preferences',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: updateAiPreferencesSchema }),
    controller.updatePreferences,
  );
  router.post(
    '/ai/reading-plan',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: aiReadingPlanSchema }),
    controller.createReadingPlan,
  );
  router.post(
    '/ai/discussions',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: aiDiscussionSchema }),
    controller.createDiscussion,
  );

  // Server-enforced premium insights endpoint
  router.get('/premium/reports/insights', requireAuth, controller.getPremiumInsights);

  return router;
}
