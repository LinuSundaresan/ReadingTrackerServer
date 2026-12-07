import { Router } from 'express';
import { createAdminController } from './admin.controller.js';
import { createAdminService } from './admin.service.js';

export function createAdminRoutes({ authMiddleware, notificationsService }) {
  const router = Router();
  const service = createAdminService({ notificationsService });
  const controller = createAdminController(service);
  const { requireAuth, requireRole, requireTrustedOrigin } = authMiddleware;

  const adminGuard = [requireAuth, requireRole('admin')];
  const adminMutationGuard = [requireAuth, requireRole('admin'), requireTrustedOrigin];

  router.get('/admin/metrics', ...adminGuard, controller.getMetrics);
  router.get('/admin/users', ...adminGuard, controller.listUsers);
  router.patch('/admin/users/:id/restriction', ...adminMutationGuard, controller.updateUserRestriction);

  router.post('/admin/catalogue/merge', ...adminMutationGuard, controller.mergeCatalogue);

  router.get('/admin/reports', ...adminGuard, controller.listReports);
  router.post('/admin/moderate', ...adminMutationGuard, controller.moderate);

  router.get('/admin/catalogs', ...adminGuard, controller.listCatalogs);
  router.post('/admin/tasks', ...adminMutationGuard, controller.createTask);
  router.patch('/admin/tasks/:id', ...adminMutationGuard, controller.updateTask);
  router.post('/admin/achievements', ...adminMutationGuard, controller.createAchievement);
  router.patch('/admin/achievements/:id', ...adminMutationGuard, controller.updateAchievement);
  router.patch('/admin/reward-rules/:id', ...adminMutationGuard, controller.updateRewardRule);
  router.patch('/admin/themes/:id', ...adminMutationGuard, controller.updateTheme);
  router.patch('/admin/events/:id', ...adminMutationGuard, controller.updateEvent);

  router.get('/admin/campaigns', ...adminGuard, controller.listCampaigns);
  router.post('/admin/campaigns', ...adminMutationGuard, controller.createCampaign);
  router.post('/admin/campaigns/:id/preview', ...adminMutationGuard, controller.previewCampaign);
  router.post('/admin/campaigns/:id/approve', ...adminMutationGuard, controller.approveCampaign);
  router.post('/admin/campaigns/:id/dispatch', ...adminMutationGuard, controller.dispatchCampaign);

  router.get('/admin/audit-logs', ...adminGuard, controller.listAuditLogs);

  return router;
}
