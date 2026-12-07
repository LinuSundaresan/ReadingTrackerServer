import { sendSuccess } from '../../shared/utils/response.js';
import {
  adminUsersQuerySchema,
  auditLogsQuerySchema,
  catalogueMergeSchema,
  createAchievementSchema,
  createCampaignSchema,
  createTaskTemplateSchema,
  idParamSchema,
  moderateTargetSchema,
  reportsQuerySchema,
  updateAchievementSchema,
  updateAdminEventSchema,
  updateRewardRuleSchema,
  updateTaskTemplateSchema,
  updateThemeSchema,
  updateUserRestrictionSchema,
} from './admin.validation.js';

export function createAdminController(adminService) {
  return {
    async getMetrics(_req, res) {
      const data = await adminService.getDashboardMetrics();
      sendSuccess(res, { data });
    },

    async listUsers(req, res) {
      const query = adminUsersQuerySchema.parse(req.query);
      const data = await adminService.listUsers(query);
      sendSuccess(res, {
        data: { users: data.users },
        meta: { pagination: data.pagination },
      });
    },

    async updateUserRestriction(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const body = updateUserRestrictionSchema.parse(req.body);
      const data = await adminService.updateUserRestriction(id, req.user, body);
      sendSuccess(res, { message: 'User restriction updated.', data });
    },

    async mergeCatalogue(req, res) {
      const body = catalogueMergeSchema.parse(req.body);
      const data = await adminService.mergeCatalogueBooks(body, req.user);
      sendSuccess(res, {
        message: body.dryRun ? 'Dry run complete.' : 'Catalogue books merged.',
        data,
      });
    },

    async listReports(req, res) {
      const query = reportsQuerySchema.parse(req.query);
      const data = await adminService.listReportsQueue(query);
      sendSuccess(res, {
        data: { reports: data.reports },
        meta: { pagination: data.pagination },
      });
    },

    async moderate(req, res) {
      const body = moderateTargetSchema.parse(req.body);
      const data = await adminService.moderateTarget(body, req.user);
      sendSuccess(res, { message: 'Moderation action applied.', data });
    },

    async listCatalogs(_req, res) {
      const data = await adminService.listManagementCatalogs();
      sendSuccess(res, { data });
    },

    async createTask(req, res) {
      const body = createTaskTemplateSchema.parse(req.body);
      const data = await adminService.createTaskTemplate(body, req.user);
      sendSuccess(res, { statusCode: 201, message: 'Task template created.', data });
    },

    async updateTask(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const body = updateTaskTemplateSchema.parse(req.body);
      const data = await adminService.updateTaskTemplate(id, body, req.user);
      sendSuccess(res, { message: 'Task template updated.', data });
    },

    async createAchievement(req, res) {
      const body = createAchievementSchema.parse(req.body);
      const data = await adminService.createAchievement(body, req.user);
      sendSuccess(res, { statusCode: 201, message: 'Achievement created.', data });
    },

    async updateAchievement(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const body = updateAchievementSchema.parse(req.body);
      const data = await adminService.updateAchievement(id, body, req.user);
      sendSuccess(res, { message: 'Achievement updated.', data });
    },

    async updateRewardRule(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const body = updateRewardRuleSchema.parse(req.body);
      const data = await adminService.updateRewardRule(id, body, req.user);
      sendSuccess(res, { message: 'Reward rule updated.', data });
    },

    async updateTheme(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const body = updateThemeSchema.parse(req.body);
      const data = await adminService.updateTheme(id, body, req.user);
      sendSuccess(res, { message: 'Theme updated.', data });
    },

    async updateEvent(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const body = updateAdminEventSchema.parse(req.body);
      const data = await adminService.updateAdminEvent(id, body, req.user);
      sendSuccess(res, { message: 'Event updated.', data });
    },

    async listCampaigns(_req, res) {
      const data = await adminService.listCampaigns();
      sendSuccess(res, { data });
    },

    async createCampaign(req, res) {
      const body = createCampaignSchema.parse(req.body);
      const data = await adminService.createCampaign(body, req.user);
      sendSuccess(res, { statusCode: 201, message: 'Campaign draft created.', data });
    },

    async previewCampaign(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await adminService.previewCampaign(id, req.user);
      sendSuccess(res, { message: 'Campaign preview computed.', data });
    },

    async approveCampaign(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await adminService.approveCampaign(id, req.user);
      sendSuccess(res, { message: 'Campaign approved.', data });
    },

    async dispatchCampaign(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await adminService.dispatchCampaign(id, req.user);
      sendSuccess(res, { message: 'Campaign dispatched.', data });
    },

    async listAuditLogs(req, res) {
      const query = auditLogsQuerySchema.parse(req.query);
      const data = await adminService.listAuditLogs(query);
      sendSuccess(res, {
        data: { logs: data.logs },
        meta: { pagination: data.pagination },
      });
    },
  };
}
