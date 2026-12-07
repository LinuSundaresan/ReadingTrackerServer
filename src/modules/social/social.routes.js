import { Router } from 'express';
import { createSocialController } from './social.controller.js';
import { createSocialFeedService } from './socialFeed.service.js';
import { createSocialGraphService } from './socialGraph.service.js';
import { createSocialLibraryService } from './socialLibrary.service.js';

export function createSocialRoutes({ authMiddleware }) {
  const router = Router();
  const graphService = createSocialGraphService();
  const feedService = createSocialFeedService();
  const libraryService = createSocialLibraryService();
  const controller = createSocialController({
    graphService,
    feedService,
    libraryService,
  });

  const { requireAuth, optionalAuth, requireTrustedOrigin, requireNotRestricted } = authMiddleware;

  // Social Graph, Follow Requests & Mutes
  router.get('/social/readers', requireAuth, controller.discoverReaders);
  router.post('/users/:id/follow', requireAuth, requireTrustedOrigin, controller.followUser);
  router.delete('/users/:id/follow', requireAuth, requireTrustedOrigin, controller.unfollowUser);
  router.get('/users/:id/followers', requireAuth, controller.listFollowers);
  router.get('/users/:id/following', requireAuth, controller.listFollowing);

  router.get('/follow-requests', requireAuth, controller.listFollowRequests);
  router.post(
    '/follow-requests/:id/accept',
    requireAuth,
    requireTrustedOrigin,
    controller.acceptFollowRequest,
  );
  router.post(
    '/follow-requests/:id/reject',
    requireAuth,
    requireTrustedOrigin,
    controller.rejectFollowRequest,
  );

  router.get('/mutes', requireAuth, controller.listMutes);
  router.post('/mutes', requireAuth, requireTrustedOrigin, controller.muteUser);
  router.delete('/mutes/:userId', requireAuth, requireTrustedOrigin, controller.unmuteUser);

  // Activity Feed, Posts, Comments, Reactions, Saved Posts & Moderation Reports
  router.get('/feed', requireAuth, controller.getFeed);
  router.post('/posts', requireAuth, requireNotRestricted, requireTrustedOrigin, controller.createPost);
  router.get('/posts/:id', requireAuth, controller.getPostById);
  router.patch('/posts/:id', requireAuth, requireTrustedOrigin, controller.updatePost);
  router.delete('/posts/:id', requireAuth, requireTrustedOrigin, controller.deletePost);

  router.get('/posts/:id/comments', requireAuth, controller.listComments);
  router.post(
    '/posts/:id/comments',
    requireAuth,
    requireNotRestricted,
    requireTrustedOrigin,
    controller.createComment,
  );
  router.delete('/comments/:id', requireAuth, requireTrustedOrigin, controller.deleteComment);

  router.post('/posts/:id/reactions', requireAuth, requireTrustedOrigin, controller.reactPost);
  router.delete('/posts/:id/reactions', requireAuth, requireTrustedOrigin, controller.unreactPost);

  router.post('/posts/:id/save', requireAuth, requireTrustedOrigin, controller.savePost);
  router.delete('/posts/:id/save', requireAuth, requireTrustedOrigin, controller.unsavePost);

  router.post('/posts/:id/report', requireAuth, requireTrustedOrigin, controller.reportPost);
  router.post('/comments/:id/report', requireAuth, requireTrustedOrigin, controller.reportComment);

  // Public Virtual Library Visit & Likes
  router.get('/users/:id/library', optionalAuth, controller.getPublicUserLibrary);
  router.post('/libraries/:id/like', requireAuth, requireTrustedOrigin, controller.likeLibrary);
  router.delete('/libraries/:id/like', requireAuth, requireTrustedOrigin, controller.unlikeLibrary);

  return router;
}
