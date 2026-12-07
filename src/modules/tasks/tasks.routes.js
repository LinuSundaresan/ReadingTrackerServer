import { Router } from 'express';
import { validateRequest } from '../../shared/middleware/validate.js';
import { createTasksController } from './tasks.controller.js';
import { createTasksService } from './tasks.service.js';
import {
  historyTasksQuerySchema,
  taskPrefParamsSchema,
  todayTasksQuerySchema,
  updateTaskPreferencesSchema,
} from './tasks.validation.js';

export function createTasksRoutes({ authMiddleware }) {
  const router = Router();
  const tasksService = createTasksService();
  const controller = createTasksController({ tasksService });
  const { requireAuth, requireTrustedOrigin } = authMiddleware;

  router.get(
    '/tasks/today',
    requireAuth,
    validateRequest({ query: todayTasksQuerySchema }),
    controller.getToday,
  );
  router.get(
    '/tasks/history',
    requireAuth,
    validateRequest({ query: historyTasksQuerySchema }),
    controller.getHistory,
  );
  router.patch(
    '/tasks/:id/preferences',
    requireAuth,
    requireTrustedOrigin,
    validateRequest({
      params: taskPrefParamsSchema,
      body: updateTaskPreferencesSchema,
    }),
    controller.updatePreferences,
  );

  return router;
}
