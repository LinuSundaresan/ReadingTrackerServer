import { sendSuccess } from '../../shared/utils/response.js';
import {
  blockUserSchema,
  createReviewSchema,
  idParamSchema,
  listBookReviewsQuerySchema,
  listUserReviewsQuerySchema,
  reportReviewSchema,
  updateReviewSchema,
  userIdParamSchema,
} from './reviews.validation.js';

export function createReviewsController(reviewsService) {
  return {
    async listBookReviews(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const query = listBookReviewsQuerySchema.parse(req.query);
      const data = await reviewsService.listBookReviews(id, req.user ?? null, query);
      sendSuccess(res, {
        data: {
          bookId: data.bookId,
          ratingStats: data.ratingStats,
          myReview: data.myReview,
          reviews: data.reviews,
        },
        meta: { pagination: data.pagination },
      });
    },

    async createBookReview(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const payload = createReviewSchema.parse(req.body);
      const data = await reviewsService.createBookReview(id, req.user, payload);
      sendSuccess(res, {
        statusCode: 201,
        message: 'Review published.',
        data,
      });
    },

    async updateReview(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const updates = updateReviewSchema.parse(req.body);
      const data = await reviewsService.updateReview(id, req.user.id, updates);
      sendSuccess(res, {
        message: 'Review updated.',
        data,
      });
    },

    async deleteReview(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await reviewsService.deleteReview(id, req.user.id);
      sendSuccess(res, {
        message: 'Review deleted.',
        data,
      });
    },

    async likeReview(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await reviewsService.likeReview(id, req.user.id, { unlike: false });
      sendSuccess(res, { data });
    },

    async unlikeReview(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await reviewsService.likeReview(id, req.user.id, { unlike: true });
      sendSuccess(res, { data });
    },

    async reportReview(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const payload = reportReviewSchema.parse(req.body);
      const data = await reviewsService.reportReview(id, req.user.id, payload);
      sendSuccess(res, {
        statusCode: 201,
        message: 'Report submitted for review.',
        data,
      });
    },

    async listUserProfileReviews(req, res) {
      const { userId } = userIdParamSchema.parse({ userId: req.params.id });
      const query = listUserReviewsQuerySchema.parse(req.query);
      const data = await reviewsService.listUserProfileReviews(userId, req.user ?? null, query);
      sendSuccess(res, {
        data: {
          profile: data.profile,
          summary: data.summary,
          reviews: data.reviews,
        },
        meta: { pagination: data.pagination },
      });
    },

    async listBlocks(req, res) {
      const data = await reviewsService.listBlockedUsers(req.user.id);
      sendSuccess(res, { data });
    },

    async blockUser(req, res) {
      const { blockedUserId } = blockUserSchema.parse(req.body);
      const data = await reviewsService.blockUser(req.user.id, blockedUserId);
      sendSuccess(res, {
        statusCode: 201,
        message: 'User blocked.',
        data,
      });
    },

    async unblockUser(req, res) {
      const { userId } = userIdParamSchema.parse(req.params);
      const data = await reviewsService.unblockUser(req.user.id, userId);
      sendSuccess(res, {
        message: 'User unblocked.',
        data,
      });
    },
  };
}
