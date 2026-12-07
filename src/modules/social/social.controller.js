import { sendSuccess } from '../../shared/utils/response.js';
import {
  commentsQuerySchema,
  createCommentSchema,
  createPostSchema,
  discoverReadersQuerySchema,
  feedQuerySchema,
  followListQuerySchema,
  idParamSchema,
  muteUserSchema,
  publicLibraryQuerySchema,
  reactPostSchema,
  reportSocialSchema,
  updatePostSchema,
  userIdParamSchema,
} from './social.validation.js';

export function createSocialController({ graphService, feedService, libraryService }) {
  return {
    async discoverReaders(req, res) {
      const query = discoverReadersQuerySchema.parse(req.query);
      const data = await graphService.discoverReaders(req.user.id, query);
      sendSuccess(res, { data });
    },

    async followUser(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await graphService.followUser(req.user.id, id);
      sendSuccess(res, {
        statusCode: data.status === 'following' || data.followRequest ? 201 : 200,
        message:
          data.status === 'following'
            ? 'Reader followed.'
            : 'Follow request sent for private approval.',
        data,
      });
    },

    async unfollowUser(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await graphService.unfollowUser(req.user.id, id);
      sendSuccess(res, {
        message: 'Follow status removed.',
        data,
      });
    },

    async listFollowRequests(req, res) {
      const data = await graphService.listFollowRequests(req.user.id);
      sendSuccess(res, { data });
    },

    async acceptFollowRequest(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await graphService.respondToFollowRequest(req.user.id, id, 'accept');
      sendSuccess(res, {
        message: 'Follow request accepted.',
        data,
      });
    },

    async rejectFollowRequest(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await graphService.respondToFollowRequest(req.user.id, id, 'reject');
      sendSuccess(res, {
        message: 'Follow request rejected.',
        data,
      });
    },

    async listFollowers(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const query = followListQuerySchema.parse(req.query);
      const data = await graphService.listFollowConnections(id, req.user.id, 'followers', query);
      sendSuccess(res, {
        data: { profile: data.profile, users: data.users },
        meta: { pagination: data.pagination },
      });
    },

    async listFollowing(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const query = followListQuerySchema.parse(req.query);
      const data = await graphService.listFollowConnections(id, req.user.id, 'following', query);
      sendSuccess(res, {
        data: { profile: data.profile, users: data.users },
        meta: { pagination: data.pagination },
      });
    },

    async listMutes(req, res) {
      const data = await graphService.listMutes(req.user.id);
      sendSuccess(res, { data });
    },

    async muteUser(req, res) {
      const { mutedUserId } = muteUserSchema.parse(req.body);
      const data = await graphService.muteUser(req.user.id, mutedUserId);
      sendSuccess(res, {
        statusCode: 201,
        message: 'Reader muted.',
        data,
      });
    },

    async unmuteUser(req, res) {
      const { userId } = userIdParamSchema.parse(req.params);
      const data = await graphService.unmuteUser(req.user.id, userId);
      sendSuccess(res, {
        message: 'Reader unmuted.',
        data,
      });
    },

    async getFeed(req, res) {
      const query = feedQuerySchema.parse(req.query);
      const data = await feedService.getFeed(req.user.id, query);
      sendSuccess(res, {
        data: { scope: data.scope, posts: data.posts },
        meta: { pagination: data.pagination },
      });
    },

    async createPost(req, res) {
      const payload = createPostSchema.parse(req.body);
      const data = await feedService.createPost(req.user.id, payload);
      sendSuccess(res, {
        statusCode: 201,
        message: 'Post published.',
        data,
      });
    },

    async getPostById(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await feedService.getPostById(id, req.user.id);
      sendSuccess(res, { data });
    },

    async updatePost(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const updates = updatePostSchema.parse(req.body);
      const data = await feedService.updatePost(id, req.user.id, updates);
      sendSuccess(res, {
        message: 'Post updated.',
        data,
      });
    },

    async deletePost(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await feedService.deletePost(id, req.user.id);
      sendSuccess(res, {
        message: 'Post deleted.',
        data,
      });
    },

    async listComments(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const query = commentsQuerySchema.parse(req.query);
      const data = await feedService.listPostComments(id, req.user.id, query);
      sendSuccess(res, {
        data: { postId: data.postId, comments: data.comments },
        meta: { pagination: data.pagination },
      });
    },

    async createComment(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const payload = createCommentSchema.parse(req.body);
      const data = await feedService.createComment(id, req.user.id, payload);
      sendSuccess(res, {
        statusCode: 201,
        message: 'Comment added.',
        data,
      });
    },

    async deleteComment(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await feedService.deleteComment(id, req.user.id);
      sendSuccess(res, {
        message: 'Comment deleted.',
        data,
      });
    },

    async reactPost(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const payload = reactPostSchema.parse(req.body || {});
      const data = await feedService.setPostReaction(id, req.user.id, {
        type: payload.type,
        remove: false,
      });
      sendSuccess(res, { data });
    },

    async unreactPost(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await feedService.setPostReaction(id, req.user.id, { remove: true });
      sendSuccess(res, { data });
    },

    async savePost(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await feedService.setSavedPost(id, req.user.id, { save: true });
      sendSuccess(res, { data });
    },

    async unsavePost(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await feedService.setSavedPost(id, req.user.id, { save: false });
      sendSuccess(res, { data });
    },

    async reportPost(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const payload = reportSocialSchema.parse(req.body);
      const data = await feedService.reportContent('post', id, req.user.id, payload);
      sendSuccess(res, {
        statusCode: 201,
        message: 'Post reported for moderation review.',
        data,
      });
    },

    async reportComment(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const payload = reportSocialSchema.parse(req.body);
      const data = await feedService.reportContent('comment', id, req.user.id, payload);
      sendSuccess(res, {
        statusCode: 201,
        message: 'Comment reported for moderation review.',
        data,
      });
    },

    async getPublicUserLibrary(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const query = publicLibraryQuerySchema.parse(req.query);
      const data = await libraryService.getPublicUserLibrary(id, req.user ?? null, query);
      sendSuccess(res, { data });
    },

    async likeLibrary(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await libraryService.toggleLibraryLike(id, req.user.id, { unlike: false });
      sendSuccess(res, { data });
    },

    async unlikeLibrary(req, res) {
      const { id } = idParamSchema.parse(req.params);
      const data = await libraryService.toggleLibraryLike(id, req.user.id, { unlike: true });
      sendSuccess(res, { data });
    },
  };
}
