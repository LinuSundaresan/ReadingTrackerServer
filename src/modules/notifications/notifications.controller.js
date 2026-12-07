import { sendSuccess } from '../../shared/utils/response.js';
import {
  idParamSchema,
  listNotificationsQuerySchema,
  registerDeviceSchema,
  updateNotificationPreferencesSchema,
} from './notifications.validation.js';

export function createNotificationsController(notificationsService) {
  return {
    async listNotifications(req, res) {
      const query = listNotificationsQuerySchema.parse(req.query);
      const data = await notificationsService.listNotifications(req.user.id, query);
      sendSuccess(res, {
        data: {
          notifications: data.notifications,
          unreadCount: data.unreadCount,
          outboxSummary: data.outboxSummary,
        },
        meta: { pagination: data.pagination },
      });
    },

    async dispatchMyReminders(req, res) {
      const data = await notificationsService.syncAndDispatchUserReminders(req.user.id);
      sendSuccess(res, {
        message: 'Reminders synchronized.',
        data,
      });
    },

    async markRead(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await notificationsService.markNotificationRead(id, req.user.id);
      sendSuccess(res, { message: 'Notification marked as read.', data });
    },

    async markAllRead(req, res) {
      const data = await notificationsService.markAllNotificationsRead(req.user.id);
      sendSuccess(res, { message: 'All notifications marked as read.', data });
    },

    async listDevices(req, res) {
      const data = await notificationsService.listDevices(req.user.id);
      sendSuccess(res, { data });
    },

    async registerDevice(req, res) {
      const payload = registerDeviceSchema.parse(req.body);
      const data = await notificationsService.registerDevice(req.user.id, payload);
      sendSuccess(res, {
        statusCode: data.created ? 201 : 200,
        message: 'Notification device registered.',
        data,
      });
    },

    async removeDevice(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await notificationsService.removeDevice(id, req.user.id);
      sendSuccess(res, { message: 'Notification device removed.', data });
    },

    async getPreferences(req, res) {
      const data = await notificationsService.getNotificationPreferences(req.user.id);
      sendSuccess(res, { data });
    },

    async updatePreferences(req, res) {
      const updates = updateNotificationPreferencesSchema.parse(req.body);
      const data = await notificationsService.updateNotificationPreferences(req.user.id, updates);
      sendSuccess(res, { message: 'Notification preferences updated.', data });
    },
  };
}
