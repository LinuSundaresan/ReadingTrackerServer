import { sendSuccess } from '../../shared/utils/response.js';
import {
  addExclusionSchema,
  bookIdParamSchema,
  discoveryFeedQuerySchema,
  rouletteQuerySchema,
  similarBooksQuerySchema,
  updateDiscoveryPreferencesSchema,
} from './discovery.validation.js';

export function createDiscoveryController(discoveryService) {
  return {
    async getFeed(req, res) {
      const query = discoveryFeedQuerySchema.parse(req.query);
      const data = await discoveryService.getDiscoveryFeed(req.user.id, query);
      sendSuccess(res, { data });
    },

    async getSimilarBooks(req, res) {
      const { bookId } = bookIdParamSchema.parse(req.params);
      const query = similarBooksQuerySchema.parse(req.query);
      const data = await discoveryService.getSimilarBooks(bookId, req.user?.id || null, query);
      sendSuccess(res, { data });
    },

    async spinRoulette(req, res) {
      const query = rouletteQuerySchema.parse(req.query);
      const data = await discoveryService.spinUnreadRoulette(req.user.id, query);
      sendSuccess(res, { data });
    },

    async getReadingPassport(req, res) {
      const data = await discoveryService.getReadingPassport(req.user.id);
      sendSuccess(res, { data });
    },

    async addExclusion(req, res) {
      const { bookId } = addExclusionSchema.parse(req.body);
      const data = await discoveryService.addBookExclusion(req.user.id, bookId);
      sendSuccess(res, {
        statusCode: 201,
        message: 'Title excluded from discovery suggestions.',
        data,
      });
    },

    async removeExclusion(req, res) {
      const { bookId } = bookIdParamSchema.parse(req.params);
      const data = await discoveryService.removeBookExclusion(req.user.id, bookId);
      sendSuccess(res, {
        message: 'Title restored to discovery eligibility.',
        data,
      });
    },

    async updatePreferences(req, res) {
      const payload = updateDiscoveryPreferencesSchema.parse(req.body);
      const data = await discoveryService.updateDiscoveryPreferences(req.user.id, payload);
      sendSuccess(res, {
        message: 'Discovery preferences updated.',
        data,
      });
    },
  };
}
