import { Router } from 'express';
import { createReviewsController } from './reviews.controller.js';
import { createReviewsService } from './reviews.service.js';

export function createReviewsRoutes({ authMiddleware }) {
  const router = Router();
  const service = createReviewsService();
  const controller = createReviewsController(service);

  const { requireAuth, optionalAuth, requireTrustedOrigin, requireNotRestricted } = authMiddleware;

  router.get('/books/:id/reviews', optionalAuth, controller.listBookReviews);
  router.post(
    '/books/:id/reviews',
    requireAuth,
    requireNotRestricted,
    requireTrustedOrigin,
    controller.createBookReview,
  );

  router.patch('/reviews/:id', requireAuth, requireNotRestricted, requireTrustedOrigin, controller.updateReview);
  router.delete('/reviews/:id', requireAuth, requireTrustedOrigin, controller.deleteReview);

  router.post('/reviews/:id/like', requireAuth, requireTrustedOrigin, controller.likeReview);
  router.delete('/reviews/:id/like', requireAuth, requireTrustedOrigin, controller.unlikeReview);
  router.post('/reviews/:id/report', requireAuth, requireTrustedOrigin, controller.reportReview);

  router.get('/users/:id/reviews', optionalAuth, controller.listUserProfileReviews);

  router.get('/blocks', requireAuth, controller.listBlocks);
  router.post('/blocks', requireAuth, requireTrustedOrigin, controller.blockUser);
  router.delete('/blocks/:userId', requireAuth, requireTrustedOrigin, controller.unblockUser);

  return router;
}
