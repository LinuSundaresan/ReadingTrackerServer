import { sendSuccess } from '../../shared/utils/response.js';
import {
  cancelEventSchema,
  createEventSchema,
  idParamSchema,
  joinEventSchema,
  listEventsQuerySchema,
  updateEventSchema,
  updateParticipationSchema,
} from './events.validation.js';

export function createEventsController(eventsService) {
  return {
    async listEvents(req, res) {
      const query = listEventsQuerySchema.parse(req.query);
      const data = await eventsService.listEvents(req.user?.id ?? null, query);
      sendSuccess(res, {
        data: {
          events: data.events,
          presets: data.presets,
        },
        meta: { pagination: data.pagination },
      });
    },

    async getEventById(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await eventsService.getEventById(id, req.user?.id ?? null);
      sendSuccess(res, { data });
    },

    async createEvent(req, res) {
      const payload = createEventSchema.parse(req.body);
      const data = await eventsService.createEvent(req.user.id, payload);
      sendSuccess(res, {
        statusCode: 201,
        message: 'Reading event created.',
        data,
      });
    },

    async updateEvent(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const updates = updateEventSchema.parse(req.body);
      const data = await eventsService.updateEvent(id, req.user.id, updates);
      sendSuccess(res, {
        message: 'Reading event updated.',
        data,
      });
    },

    async deleteOrCancelEvent(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const body = cancelEventSchema.parse(req.body || {});
      const data = await eventsService.cancelEvent(id, req.user.id, body.reason ?? null);
      sendSuccess(res, {
        message: 'Reading event cancelled.',
        data,
      });
    },

    async joinEvent(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const payload = joinEventSchema.parse(req.body || {});
      const data = await eventsService.joinEvent(id, req.user.id, payload);
      sendSuccess(res, {
        statusCode: data.alreadyJoined ? 200 : 201,
        message: data.alreadyJoined ? 'Already participating.' : 'Joined reading event.',
        data,
      });
    },

    async leaveEvent(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await eventsService.leaveEvent(id, req.user.id);
      sendSuccess(res, {
        message: 'Left reading event.',
        data,
      });
    },

    async updateParticipation(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const updates = updateParticipationSchema.parse(req.body);
      const data = await eventsService.updateParticipation(id, req.user.id, updates);
      sendSuccess(res, {
        message: 'Event participation preferences saved.',
        data,
      });
    },

    async getEventProgress(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await eventsService.evaluateAndSyncProgress(id, req.user.id);
      sendSuccess(res, { data });
    },

    async getEventLeaderboard(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await eventsService.getEventLeaderboard(id, req.user?.id ?? null);
      sendSuccess(res, { data });
    },
  };
}
