import { Router } from 'express';
import { validateRequest } from '../../shared/middleware/validate.js';
import { createReadingController } from './reading.controller.js';
import { createReadingService } from './reading.service.js';
import { createReadingSessionService } from './readingSession.service.js';
import {
  abandonCycleSchema,
  createManualSessionSchema,
  deleteSessionSchema,
  finishCycleSchema,
  finishSessionSchema,
  idParamSchema,
  listReadingCyclesQuerySchema,
  listSessionsQuerySchema,
  offlineSyncSessionSchema,
  sessionTransitionSchema,
  startCycleSchema,
  startSessionSchema,
  updateProgressSchema,
  updateSessionSchema,
} from './reading.validation.js';

export function createReadingRoutes({ authMiddleware }) {
  const router = Router();
  const service = createReadingService();
  const sessionService = createReadingSessionService();
  const controller = createReadingController({
    readingService: service,
    readingSessionService: sessionService,
  });
  const { requireAuth, requireTrustedOrigin } = authMiddleware;

  // Reading Cycles
  router.get(
    '/reading/cycles',
    requireAuth,
    validateRequest({ query: listReadingCyclesQuerySchema }),
    controller.listCycles,
  );
  router.post(
    '/reading/cycles',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: startCycleSchema }),
    controller.startCycle,
  );
  router.patch(
    '/reading/cycles/:id/progress',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema, body: updateProgressSchema }),
    controller.updateProgress,
  );
  router.post(
    '/reading/cycles/:id/finish',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema, body: finishCycleSchema }),
    controller.finishCycle,
  );
  router.post(
    '/reading/cycles/:id/abandon',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema, body: abandonCycleSchema }),
    controller.abandonCycle,
  );

  // Reading Sessions & Timer
  router.get('/reading/sessions/active', requireAuth, controller.getActiveSession);
  router.get(
    '/reading/sessions',
    requireAuth,
    validateRequest({ query: listSessionsQuerySchema }),
    controller.listSessions,
  );
  router.post(
    '/reading/sessions/start',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: startSessionSchema }),
    controller.startSession,
  );
  router.post(
    '/reading/sessions/manual',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: createManualSessionSchema }),
    controller.createManualSession,
  );
  router.post(
    '/reading/sessions/offline-sync',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ body: offlineSyncSessionSchema }),
    controller.syncOfflineSession,
  );
  router.post(
    '/reading/sessions/:id/pause',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema, body: sessionTransitionSchema }),
    controller.pauseSession,
  );
  router.post(
    '/reading/sessions/:id/resume',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema, body: sessionTransitionSchema }),
    controller.resumeSession,
  );
  router.post(
    '/reading/sessions/:id/finish',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema, body: finishSessionSchema }),
    controller.finishSession,
  );
  router.post(
    '/reading/sessions/:id/cancel',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema, body: sessionTransitionSchema }),
    controller.cancelSession,
  );
  router.patch(
    '/reading/sessions/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema, body: updateSessionSchema }),
    controller.updateSession,
  );
  router.delete(
    '/reading/sessions/:id',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({ params: idParamSchema, body: deleteSessionSchema }),
    controller.deleteSession,
  );

  return router;
}
