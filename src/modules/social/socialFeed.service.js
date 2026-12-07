import mongoose from 'mongoose';
import { AppError } from '../../shared/utils/errors.js';
import { Book } from '../catalogue/book.model.js';
import { sanitizePlainText } from '../journal/journalSanitizer.js';
import { User } from '../users/user.model.js';
import { Follow } from './follow.model.js';
import { Post, sanitizePost } from './post.model.js';
import { PostComment, sanitizePostComment } from './postComment.model.js';
import { PostReaction } from './postReaction.model.js';
import { SavedPost } from './savedPost.model.js';
import {
  decodeDateIdCursor,
  encodeDateIdCursor,
  getBidirectionalBlockedIds,
  getMutedUserIds,
  isAcceptedFollower,
  isBlockedBetween,
} from './socialPrivacy.helper.js';
import { SocialReport } from './socialReport.model.js';

export const AUTO_HIDE_SOCIAL_REPORT_THRESHOLD = 3;

function authorCanEmitAutomatedFeed(userDoc) {
  const privacy = userDoc?.preferences?.privacy;
  return Boolean(
    privacy &&
      privacy.showReadingActivity &&
      !userDoc?.socialSettings?.suppressAutomatedActivity &&
      privacy.profileVisibility !== 'private',
  );
}

async function recomputePostReactionStats(postId) {
  const objPostId = new mongoose.Types.ObjectId(String(postId));
  const grouped = await PostReaction.aggregate([
    { $match: { postId: objPostId } },
    { $group: { _id: '$type', count: { $sum: 1 } } },
  ]);

  const reactionBreakdown = { like: 0, celebrate: 0, insightful: 0, love: 0 };
  let reactionsCount = 0;
  for (const row of grouped) {
    if (Object.prototype.hasOwnProperty.call(reactionBreakdown, row._id)) {
      reactionBreakdown[row._id] = Number(row.count || 0);
      reactionsCount += Number(row.count || 0);
    }
  }

  await Post.updateOne({ _id: objPostId }, { $set: { reactionsCount, reactionBreakdown } });
  return { reactionsCount, reactionBreakdown };
}

async function recomputePostCommentsCount(postId) {
  const count = await PostComment.countDocuments({
    postId,
    moderationStatus: 'active',
  });
  await Post.updateOne({ _id: postId }, { $set: { commentsCount: count } });
  return count;
}

export function createSocialFeedService() {
  async function attachViewerPostFlags(posts, viewerId) {
    if (!posts.length || !viewerId) {
      return { reactionMap: new Map(), savedSet: new Set() };
    }
    const postIds = posts.map((p) => p._id);
    const [reactions, saved] = await Promise.all([
      PostReaction.find({ postId: { $in: postIds }, userId: viewerId }).select('postId type'),
      SavedPost.find({ postId: { $in: postIds }, userId: viewerId }).select('postId'),
    ]);

    return {
      reactionMap: new Map(reactions.map((r) => [String(r.postId), r.type])),
      savedSet: new Set(saved.map((s) => String(s.postId))),
    };
  }

  async function assertPostReadable(postId, viewerId) {
    const post = await Post.findById(postId)
      .populate({ path: 'authorId', select: 'username preferences.privacy socialSettings' })
      .populate({ path: 'bookId', select: 'title' });

    if (!post || post.moderationStatus === 'deleted') {
      throw new AppError(404, 'NOT_FOUND', 'Post was not found.');
    }

    const author = post.authorId;
    const authorIdStr = String(author?._id ?? post.authorId);
    const isOwner = Boolean(viewerId && String(viewerId) === authorIdStr);

    if (post.moderationStatus === 'hidden') {
      throw new AppError(404, 'NOT_FOUND', 'Post is unavailable.');
    }

    if (!isOwner) {
      if (viewerId && (await isBlockedBetween(viewerId, authorIdStr))) {
        throw new AppError(403, 'CONTENT_HIDDEN', 'Post is unavailable due to block settings.');
      }

      const profileVis = author?.preferences?.privacy?.profileVisibility || 'private';
      if (profileVis === 'private' || post.audience === 'private') {
        throw new AppError(403, 'PROFILE_PRIVATE', 'This post is private.');
      }

      if (post.type !== 'text' && !authorCanEmitAutomatedFeed(author)) {
        throw new AppError(403, 'CONTENT_HIDDEN', 'This activity update is suppressed.');
      }

      if (post.audience === 'followers' || profileVis === 'followers') {
        const following = viewerId ? await isAcceptedFollower(viewerId, authorIdStr) : false;
        if (!following) {
          throw new AppError(403, 'PROFILE_PRIVATE', 'Only followers can view this post.');
        }
      }
    }

    return post;
  }

  async function getFeed(viewerId, query = {}) {
    const scope = query.scope || 'following';
    const limit = query.limit || 10;
    const cursorData = decodeDateIdCursor(query.cursor, scope);

    if (scope === 'saved') {
      const savedBaseFilter = { userId: viewerId };
      const savedFilter = cursorData
        ? {
            $and: [
              savedBaseFilter,
              {
                $or: [
                  { createdAt: { $lt: cursorData.createdAt } },
                  { createdAt: cursorData.createdAt, _id: { $lt: cursorData.id } },
                ],
              },
            ],
          }
        : savedBaseFilter;

      const savedDocs = await SavedPost.find(savedFilter)
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1);
      const hasMore = savedDocs.length > limit;
      const pageSaved = hasMore ? savedDocs.slice(0, limit) : savedDocs;
      const nextCursor = hasMore
        ? encodeDateIdCursor(pageSaved[pageSaved.length - 1], { scope })
        : null;

      const postIds = pageSaved.map((s) => s.postId);
      const rawPosts = postIds.length
        ? await Post.find({ _id: { $in: postIds }, moderationStatus: 'active' })
            .populate({ path: 'authorId', select: 'username preferences.privacy socialSettings' })
            .populate({ path: 'bookId', select: 'title' })
        : [];

      const postById = new Map(rawPosts.map((p) => [String(p._id), p]));
      const [blockedIds, mutedIds, followDocs] = await Promise.all([
        getBidirectionalBlockedIds(viewerId),
        getMutedUserIds(viewerId),
        Follow.find({ followerId: viewerId }).select('followeeId'),
      ]);
      const blockedSet = new Set(blockedIds);
      const mutedSet = new Set(mutedIds);
      const followingSet = new Set(followDocs.map((f) => String(f.followeeId)));

      const orderedPosts = [];
      for (const s of pageSaved) {
        const p = postById.get(String(s.postId));
        if (!p || p.moderationStatus !== 'active') continue;
        const author = p.authorId;
        const aid = String(author?._id ?? p.authorId);
        const isSelf = aid === String(viewerId);
        if (!isSelf) {
          if (blockedSet.has(aid) || mutedSet.has(aid)) continue;
          const vis = author?.preferences?.privacy?.profileVisibility || 'private';
          if (vis === 'private' || p.audience === 'private') continue;
          if (p.type !== 'text' && !authorCanEmitAutomatedFeed(author)) continue;
          if ((p.audience === 'followers' || vis === 'followers') && !followingSet.has(aid)) continue;
        }
        orderedPosts.push(p);
      }

      const { reactionMap, savedSet } = await attachViewerPostFlags(orderedPosts, viewerId);
      return {
        scope,
        posts: orderedPosts.map((p) =>
          sanitizePost(p, {
            myReaction: reactionMap.get(String(p._id)) || null,
            savedByMe: savedSet.has(String(p._id)),
          }),
        ),
        pagination: { limit, nextCursor, hasMore },
      };
    }

    const [blockedIds, mutedIds] = await Promise.all([
      getBidirectionalBlockedIds(viewerId),
      getMutedUserIds(viewerId),
    ]);
    const hiddenAuthorIds = new Set([...blockedIds, ...mutedIds]);

    let visibilityOrClauses = [];

    if (scope === 'mine') {
      visibilityOrClauses = [{ authorId: viewerId }];
    } else if (scope === 'following') {
      const follows = await Follow.find({ followerId: viewerId }).select('followeeId');
      const followeeIds = follows
        .map((f) => String(f.followeeId))
        .filter((id) => !hiddenAuthorIds.has(id));

      const followeeUsers = followeeIds.length
        ? await User.find({ _id: { $in: followeeIds } }).select('preferences.privacy socialSettings')
        : [];

      const textOnlyFollowees = [];
      const activityFollowees = [];
      for (const u of followeeUsers) {
        const vis = u.preferences?.privacy?.profileVisibility || 'private';
        if (vis === 'private') continue;
        if (authorCanEmitAutomatedFeed(u)) {
          activityFollowees.push(u._id);
        } else {
          textOnlyFollowees.push(u._id);
        }
      }

      visibilityOrClauses.push({ authorId: viewerId });
      if (textOnlyFollowees.length) {
        visibilityOrClauses.push({
          authorId: { $in: textOnlyFollowees },
          audience: { $in: ['public', 'followers'] },
          type: 'text',
        });
      }
      if (activityFollowees.length) {
        visibilityOrClauses.push({
          authorId: { $in: activityFollowees },
          audience: { $in: ['public', 'followers'] },
        });
      }
    } else {
      // Explore: strictly public profiles, public audience, excluding blocked & muted users
      const publicUsers = await User.find({
        _id: { $nin: Array.from(hiddenAuthorIds) },
        'preferences.privacy.profileVisibility': 'public',
      }).select('_id preferences.privacy socialSettings');

      const publicTextOnlyIds = [];
      const publicActivityIds = [];
      for (const u of publicUsers) {
        if (String(u._id) === String(viewerId)) continue;
        if (authorCanEmitAutomatedFeed(u)) {
          publicActivityIds.push(u._id);
        } else {
          publicTextOnlyIds.push(u._id);
        }
      }

      visibilityOrClauses.push({ authorId: viewerId, audience: 'public' });
      if (publicTextOnlyIds.length) {
        visibilityOrClauses.push({
          authorId: { $in: publicTextOnlyIds },
          audience: 'public',
          type: 'text',
        });
      }
      if (publicActivityIds.length) {
        visibilityOrClauses.push({
          authorId: { $in: publicActivityIds },
          audience: 'public',
        });
      }
    }

    const baseFilter = {
      moderationStatus: 'active',
      $or: visibilityOrClauses,
    };

    const mongoFilter = cursorData
      ? {
          $and: [
            baseFilter,
            {
              $or: [
                { createdAt: { $lt: cursorData.createdAt } },
                { createdAt: cursorData.createdAt, _id: { $lt: cursorData.id } },
              ],
            },
          ],
        }
      : baseFilter;

    const docs = await Post.find(mongoFilter)
      .populate({ path: 'authorId', select: 'username preferences.privacy socialSettings' })
      .populate({ path: 'bookId', select: 'title' })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1);

    const hasMore = docs.length > limit;
    const pageDocs = hasMore ? docs.slice(0, limit) : docs;
    const nextCursor = hasMore
      ? encodeDateIdCursor(pageDocs[pageDocs.length - 1], { scope })
      : null;

    const { reactionMap, savedSet } = await attachViewerPostFlags(pageDocs, viewerId);
    return {
      scope,
      posts: pageDocs.map((p) =>
        sanitizePost(p, {
          myReaction: reactionMap.get(String(p._id)) || null,
          savedByMe: savedSet.has(String(p._id)),
        }),
      ),
      pagination: { limit, nextCursor, hasMore },
    };
  }

  async function createPost(userId, payload) {
    let bookDoc = null;
    if (payload.bookId) {
      bookDoc = await Book.findById(payload.bookId).select('title reviewStatus createdBy');
      if (
        !bookDoc ||
        bookDoc.reviewStatus === 'rejected' ||
        (bookDoc.reviewStatus === 'pending_review' && String(bookDoc.createdBy) !== String(userId))
      ) {
        throw new AppError(404, 'NOT_FOUND', 'Referenced book was not found.');
      }
    }

    const sanitizedText = payload.text ? sanitizePlainText(payload.text) : null;
    const sanitizedAttachments = (payload.attachments || []).map((att) => ({
      url: att.url,
      alt: att.alt ? sanitizePlainText(att.alt) : '',
      mimeType: att.mimeType || 'image/jpeg',
      sizeBytes: Number(att.sizeBytes || 0),
    }));

    if (!sanitizedText && sanitizedAttachments.length === 0) {
      throw new AppError(400, 'EMPTY_POST', 'Post cannot be empty after sanitization.');
    }

    const post = await Post.create({
      authorId: userId,
      type: 'text',
      audience: payload.audience || 'public',
      text: sanitizedText,
      attachments: sanitizedAttachments,
      bookId: bookDoc ? bookDoc._id : null,
      metadata: bookDoc ? { bookTitle: bookDoc.title } : {},
      moderationStatus: 'active',
    });

    await post.populate([
      { path: 'authorId', select: 'username preferences.privacy' },
      { path: 'bookId', select: 'title' },
    ]);

    return { post: sanitizePost(post) };
  }

  async function getPostById(postId, viewerId) {
    const post = await assertPostReadable(postId, viewerId);
    const { reactionMap, savedSet } = await attachViewerPostFlags([post], viewerId);
    return {
      post: sanitizePost(post, {
        myReaction: reactionMap.get(String(post._id)) || null,
        savedByMe: savedSet.has(String(post._id)),
      }),
    };
  }

  async function updatePost(postId, userId, updates) {
    const post = await Post.findById(postId);
    if (!post || post.moderationStatus === 'deleted') {
      throw new AppError(404, 'NOT_FOUND', 'Post was not found.');
    }
    if (String(post.authorId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the author can edit this post.');
    }

    if (updates.text !== undefined) {
      const cleanText = updates.text ? sanitizePlainText(updates.text) : null;
      post.text = cleanText;
    }
    if (updates.audience !== undefined) {
      post.audience = updates.audience;
    }
    if (updates.attachments !== undefined) {
      post.attachments = updates.attachments.map((att) => ({
        url: att.url,
        alt: att.alt ? sanitizePlainText(att.alt) : '',
        mimeType: att.mimeType || 'image/jpeg',
        sizeBytes: Number(att.sizeBytes || 0),
      }));
    }

    if (!post.text && (!post.attachments || post.attachments.length === 0)) {
      throw new AppError(400, 'EMPTY_POST', 'Post cannot remain empty.');
    }

    await post.save();
    await post.populate([
      { path: 'authorId', select: 'username preferences.privacy' },
      { path: 'bookId', select: 'title' },
    ]);

    const { reactionMap, savedSet } = await attachViewerPostFlags([post], userId);
    return {
      post: sanitizePost(post, {
        myReaction: reactionMap.get(String(post._id)) || null,
        savedByMe: savedSet.has(String(post._id)),
      }),
    };
  }

  async function deletePost(postId, userId) {
    const post = await Post.findById(postId);
    if (!post || post.moderationStatus === 'deleted') {
      throw new AppError(404, 'NOT_FOUND', 'Post was not found.');
    }
    if (String(post.authorId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the author can delete this post.');
    }

    post.moderationStatus = 'deleted';
    await post.save();
    await SavedPost.deleteMany({ postId: post._id });

    return { deleted: true, postId: String(post._id) };
  }

  async function listPostComments(postId, viewerId, query = {}) {
    await assertPostReadable(postId, viewerId);

    const limit = query.limit || 20;
    const cursorData = decodeDateIdCursor(query.cursor, 'comments');
    const [blockedIds, mutedIds] = await Promise.all([
      getBidirectionalBlockedIds(viewerId),
      getMutedUserIds(viewerId),
    ]);
    const hiddenAuthors = Array.from(new Set([...blockedIds, ...mutedIds]));

    const baseFilter = {
      postId,
      moderationStatus: 'active',
      ...(hiddenAuthors.length ? { authorId: { $nin: hiddenAuthors } } : {}),
    };

    const mongoFilter = cursorData
      ? {
          $and: [
            baseFilter,
            {
              $or: [
                { createdAt: { $gt: cursorData.createdAt } },
                { createdAt: cursorData.createdAt, _id: { $gt: cursorData.id } },
              ],
            },
          ],
        }
      : baseFilter;

    const docs = await PostComment.find(mongoFilter)
      .populate({ path: 'authorId', select: 'username preferences.privacy socialSettings' })
      .sort({ createdAt: 1, _id: 1 })
      .limit(limit + 1);

    const hasMore = docs.length > limit;
    const pageDocs = hasMore ? docs.slice(0, limit) : docs;
    const nextCursor = hasMore
      ? encodeDateIdCursor(pageDocs[pageDocs.length - 1], { scope: 'comments' })
      : null;

    return {
      postId: String(postId),
      comments: pageDocs.map((c) => sanitizePostComment(c)),
      pagination: { limit, nextCursor, hasMore },
    };
  }

  async function createComment(postId, userId, payload) {
    await assertPostReadable(postId, userId);

    const cleanText = sanitizePlainText(payload.text);
    if (!cleanText) {
      throw new AppError(400, 'EMPTY_COMMENT', 'Comment cannot be empty after sanitization.');
    }

    const comment = await PostComment.create({
      postId,
      authorId: userId,
      text: cleanText,
      moderationStatus: 'active',
    });
    const commentsCount = await recomputePostCommentsCount(postId);
    await comment.populate({ path: 'authorId', select: 'username preferences.privacy' });

    return {
      comment: sanitizePostComment(comment),
      commentsCount,
    };
  }

  async function deleteComment(commentId, userId) {
    const comment = await PostComment.findById(commentId);
    if (!comment || comment.moderationStatus === 'deleted') {
      throw new AppError(404, 'NOT_FOUND', 'Comment was not found.');
    }
    if (String(comment.authorId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the comment author can delete this comment.');
    }

    comment.moderationStatus = 'deleted';
    await comment.save();
    const commentsCount = await recomputePostCommentsCount(comment.postId);

    return {
      deleted: true,
      commentId: String(comment._id),
      postId: String(comment.postId),
      commentsCount,
    };
  }

  async function setPostReaction(postId, userId, { type = 'like', remove = false } = {}) {
    await assertPostReadable(postId, userId);

    if (remove) {
      await PostReaction.deleteOne({ postId, userId });
    } else {
      await PostReaction.findOneAndUpdate(
        { postId, userId },
        { $set: { type } },
        { upsert: true, returnDocument: 'after' },
      );
    }

    const stats = await recomputePostReactionStats(postId);
    return {
      postId: String(postId),
      myReaction: remove ? null : type,
      ...stats,
    };
  }

  async function setSavedPost(postId, userId, { save = true } = {}) {
    await assertPostReadable(postId, userId);

    if (save) {
      try {
        await SavedPost.create({ userId, postId });
      } catch (err) {
        if (err?.code !== 11000) throw err;
      }
    } else {
      await SavedPost.deleteOne({ userId, postId });
    }

    return {
      postId: String(postId),
      savedByMe: save,
    };
  }

  async function reportContent(targetType, targetId, reporterId, payload) {
    if (targetType === 'post') {
      const post = await Post.findById(targetId);
      if (!post || post.moderationStatus === 'deleted') {
        throw new AppError(404, 'NOT_FOUND', 'Post was not found.');
      }
      if (String(post.authorId) === String(reporterId)) {
        throw new AppError(400, 'SELF_REPORT_NOT_ALLOWED', 'You cannot report your own post.');
      }

      try {
        await SocialReport.create({
          targetType: 'post',
          targetId: post._id,
          reporterId,
          reason: payload.reason,
          details: payload.details ? sanitizePlainText(payload.details) : null,
        });
      } catch (err) {
        if (err?.code === 11000) {
          throw new AppError(409, 'ALREADY_REPORTED', 'You have already reported this post.');
        }
        throw err;
      }

      const reportCount = await SocialReport.countDocuments({
        targetType: 'post',
        targetId: post._id,
      });
      post.reportCount = reportCount;
      if (reportCount >= AUTO_HIDE_SOCIAL_REPORT_THRESHOLD) {
        post.moderationStatus = 'hidden';
      }
      await post.save();

      return {
        reported: true,
        targetType: 'post',
        targetId: String(post._id),
        reportCount,
        hidden: post.moderationStatus === 'hidden',
      };
    }

    const comment = await PostComment.findById(targetId);
    if (!comment || comment.moderationStatus === 'deleted') {
      throw new AppError(404, 'NOT_FOUND', 'Comment was not found.');
    }
    if (String(comment.authorId) === String(reporterId)) {
      throw new AppError(400, 'SELF_REPORT_NOT_ALLOWED', 'You cannot report your own comment.');
    }

    try {
      await SocialReport.create({
        targetType: 'comment',
        targetId: comment._id,
        reporterId,
        reason: payload.reason,
        details: payload.details ? sanitizePlainText(payload.details) : null,
      });
    } catch (err) {
      if (err?.code === 11000) {
        throw new AppError(409, 'ALREADY_REPORTED', 'You have already reported this comment.');
      }
      throw err;
    }

    const reportCount = await SocialReport.countDocuments({
      targetType: 'comment',
      targetId: comment._id,
    });
    comment.reportCount = reportCount;
    if (reportCount >= AUTO_HIDE_SOCIAL_REPORT_THRESHOLD) {
      comment.moderationStatus = 'hidden';
    }
    await comment.save();
    if (comment.moderationStatus === 'hidden') {
      await recomputePostCommentsCount(comment.postId);
    }

    return {
      reported: true,
      targetType: 'comment',
      targetId: String(comment._id),
      reportCount,
      hidden: comment.moderationStatus === 'hidden',
    };
  }

  return {
    getFeed,
    createPost,
    getPostById,
    updatePost,
    deletePost,
    listPostComments,
    createComment,
    deleteComment,
    setPostReaction,
    setSavedPost,
    reportContent,
  };
}
