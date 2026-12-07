import mongoose from 'mongoose';
import { AppError } from '../../shared/utils/errors.js';
import { Book } from '../catalogue/book.model.js';
import { sanitizePlainText } from '../journal/journalSanitizer.js';
import { Follow } from '../social/follow.model.js';
import { FollowRequest } from '../social/followRequest.model.js';
import { maybePublishReviewActivity } from '../social/socialActivity.service.js';
import { assertProfileViewable } from '../social/socialPrivacy.helper.js';
import { User } from '../users/user.model.js';
import { Review, sanitizeReview } from './review.model.js';
import { ReviewLike } from './reviewLike.model.js';
import { ReviewReport } from './reviewReport.model.js';
import { UserBlock } from './userBlock.model.js';

export const AUTO_HIDE_REPORT_THRESHOLD = 3;

function cleanOptionalReviewText(raw) {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const sanitized = sanitizePlainText(raw);
  return sanitized || null;
}

function encodeReviewCursor(doc, sort) {
  if (!doc) return null;
  return Buffer.from(
    JSON.stringify({
      sort,
      id: String(doc._id),
      createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : null,
      rating: Number(doc.rating || 0),
      likesCount: Number(doc.likesCount || 0),
    }),
    'utf8',
  ).toString('base64url');
}

function decodeReviewCursor(rawCursor, expectedSort) {
  if (!rawCursor) return null;
  try {
    const parsed = JSON.parse(Buffer.from(rawCursor, 'base64url').toString('utf8'));
    if (
      !parsed ||
      parsed.sort !== expectedSort ||
      !mongoose.Types.ObjectId.isValid(parsed.id) ||
      !parsed.createdAt
    ) {
      throw new Error('Malformed cursor fields');
    }
    const cursorDate = new Date(parsed.createdAt);
    if (Number.isNaN(cursorDate.getTime())) {
      throw new Error('Malformed cursor timestamp');
    }
    return {
      id: new mongoose.Types.ObjectId(parsed.id),
      createdAt: cursorDate,
      rating: Number(parsed.rating || 0),
      likesCount: Number(parsed.likesCount || 0),
    };
  } catch {
    throw new AppError(400, 'INVALID_CURSOR', 'Invalid pagination cursor.');
  }
}

function buildSortAndCursorFilter(sort, cursorData) {
  const sortSpecByKey = {
    newest: { createdAt: -1, _id: -1 },
    highest: { rating: -1, createdAt: -1, _id: -1 },
    lowest: { rating: 1, createdAt: -1, _id: -1 },
    helpful: { likesCount: -1, createdAt: -1, _id: -1 },
  };
  const sortSpec = sortSpecByKey[sort] || sortSpecByKey.newest;
  if (!cursorData) return { sortSpec, cursorFilter: null };

  const { id, createdAt, rating, likesCount } = cursorData;
  if (sort === 'highest') {
    return {
      sortSpec,
      cursorFilter: {
        $or: [
          { rating: { $lt: rating } },
          { rating, createdAt: { $lt: createdAt } },
          { rating, createdAt, _id: { $lt: id } },
        ],
      },
    };
  }
  if (sort === 'lowest') {
    return {
      sortSpec,
      cursorFilter: {
        $or: [
          { rating: { $gt: rating } },
          { rating, createdAt: { $lt: createdAt } },
          { rating, createdAt, _id: { $lt: id } },
        ],
      },
    };
  }
  if (sort === 'helpful') {
    return {
      sortSpec,
      cursorFilter: {
        $or: [
          { likesCount: { $lt: likesCount } },
          { likesCount, createdAt: { $lt: createdAt } },
          { likesCount, createdAt, _id: { $lt: id } },
        ],
      },
    };
  }

  return {
    sortSpec,
    cursorFilter: {
      $or: [
        { createdAt: { $lt: createdAt } },
        { createdAt, _id: { $lt: id } },
      ],
    },
  };
}

export async function recomputeBookRatingAggregate(bookId) {
  const objBookId = new mongoose.Types.ObjectId(String(bookId));
  const grouped = await Review.aggregate([
    {
      $match: {
        bookId: objBookId,
        status: 'active',
        isCurrent: true,
      },
    },
    {
      $group: {
        _id: '$rating',
        count: { $sum: 1 },
      },
    },
  ]);

  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let ratingsCount = 0;
  let weightedSum = 0;

  for (const row of grouped) {
    const star = Number(row._id);
    const cnt = Number(row.count || 0);
    if (star >= 1 && star <= 5) {
      distribution[star] = cnt;
      ratingsCount += cnt;
      weightedSum += star * cnt;
    }
  }

  const averageRating =
    ratingsCount > 0 ? Math.round((weightedSum / ratingsCount) * 100) / 100 : 0;

  const ratingStats = {
    averageRating,
    ratingsCount,
    distribution,
  };

  await Book.updateOne({ _id: objBookId }, { $set: { ratingStats } });
  return ratingStats;
}

export function createReviewsService() {
  async function assertBookViewable(bookId, viewer = null) {
    const book = await Book.findById(bookId);
    if (!book || book.reviewStatus === 'rejected') {
      throw new AppError(404, 'NOT_FOUND', 'Book was not found.');
    }
    if (
      book.reviewStatus === 'pending_review' &&
      viewer?.role !== 'admin' &&
      (!viewer?.id || String(book.createdBy) !== String(viewer.id))
    ) {
      throw new AppError(404, 'NOT_FOUND', 'Book was not found.');
    }
    return book;
  }

  async function getBidirectionalBlockedIds(viewerId) {
    if (!viewerId) return [];
    const blocks = await UserBlock.find({
      $or: [{ blockerId: viewerId }, { blockedId: viewerId }],
    }).select('blockerId blockedId');

    const blockedSet = new Set();
    for (const b of blocks) {
      if (String(b.blockerId) === String(viewerId)) {
        blockedSet.add(String(b.blockedId));
      } else {
        blockedSet.add(String(b.blockerId));
      }
    }
    return Array.from(blockedSet);
  }

  async function isBlockedBetween(userAId, userBId) {
    if (!userAId || !userBId) return false;
    if (String(userAId) === String(userBId)) return false;
    const hit = await UserBlock.exists({
      $or: [
        { blockerId: userAId, blockedId: userBId },
        { blockerId: userBId, blockedId: userAId },
      ],
    });
    return Boolean(hit);
  }

  async function attachLikedByMe(reviews, viewerId) {
    if (!reviews.length || !viewerId) return new Set();
    const reviewIds = reviews.map((r) => r._id);
    const likes = await ReviewLike.find({
      reviewId: { $in: reviewIds },
      userId: viewerId,
    }).select('reviewId');
    return new Set(likes.map((l) => String(l.reviewId)));
  }

  async function listBookReviews(bookId, viewer = null, query = {}) {
    const book = await assertBookViewable(bookId, viewer);
    const sort = query.sort || 'newest';
    const limit = query.limit || 10;
    const cursorData = decodeReviewCursor(query.cursor, sort);
    const { sortSpec, cursorFilter } = buildSortAndCursorFilter(sort, cursorData);
    const hideSpoilers = query.hideSpoilers === 'true';

    const blockedUserIds = await getBidirectionalBlockedIds(viewer?.id || null);

    const baseFilter = {
      bookId: book._id,
      status: 'active',
      isCurrent: true,
      ...(blockedUserIds.length ? { userId: { $nin: blockedUserIds } } : {}),
    };

    const mongoFilter = cursorFilter ? { $and: [baseFilter, cursorFilter] } : baseFilter;

    const rawReviews = await Review.find(mongoFilter)
      .populate({
        path: 'userId',
        select: 'username preferences.privacy.profileVisibility',
      })
      .sort(sortSpec)
      .limit(limit + 1);

    const hasMore = rawReviews.length > limit;
    const pageDocs = hasMore ? rawReviews.slice(0, limit) : rawReviews;
    const nextCursor = hasMore ? encodeReviewCursor(pageDocs[pageDocs.length - 1], sort) : null;

    const [likedSet, myReviewDoc] = await Promise.all([
      attachLikedByMe(pageDocs, viewer?.id || null),
      viewer?.id
        ? Review.findOne({
            bookId: book._id,
            userId: viewer.id,
            status: 'active',
            isCurrent: true,
          }).populate({
            path: 'userId',
            select: 'username preferences.privacy.profileVisibility',
          })
        : null,
    ]);

    let myReviewLiked = false;
    if (myReviewDoc && viewer?.id) {
      myReviewLiked = Boolean(
        await ReviewLike.exists({ reviewId: myReviewDoc._id, userId: viewer.id }),
      );
    }

    const maskIfRequested = (sanitized) => {
      if (hideSpoilers && sanitized?.containsSpoiler) {
        return { ...sanitized, text: null };
      }
      return sanitized;
    };

    const aggregateStats = book.ratingStats || {
      averageRating: 0,
      ratingsCount: 0,
      distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    };

    return {
      bookId: String(book._id),
      ratingStats: {
        averageRating: Number(aggregateStats.averageRating || 0),
        ratingsCount: Number(aggregateStats.ratingsCount || 0),
        distribution: {
          1: Number(aggregateStats.distribution?.[1] || 0),
          2: Number(aggregateStats.distribution?.[2] || 0),
          3: Number(aggregateStats.distribution?.[3] || 0),
          4: Number(aggregateStats.distribution?.[4] || 0),
          5: Number(aggregateStats.distribution?.[5] || 0),
        },
      },
      myReview: myReviewDoc
        ? sanitizeReview(myReviewDoc, { likedByMe: myReviewLiked })
        : null,
      reviews: pageDocs.map((doc) =>
        maskIfRequested(sanitizeReview(doc, { likedByMe: likedSet.has(String(doc._id)) })),
      ),
      pagination: {
        sort,
        limit,
        hasMore,
        nextCursor,
      },
    };
  }

  async function createBookReview(bookId, user, payload) {
    const book = await assertBookViewable(bookId, user);

    const existingCurrent = await Review.findOne({
      userId: user.id,
      bookId: book._id,
      isCurrent: true,
    });
    if (existingCurrent) {
      throw new AppError(
        409,
        'DUPLICATE_REVIEW',
        'You already have an active review for this book. Edit or delete your existing review instead.',
      );
    }

    let created;
    try {
      created = await Review.create({
        userId: user.id,
        bookId: book._id,
        rating: payload.rating,
        text: cleanOptionalReviewText(payload.text) ?? null,
        containsSpoiler: Boolean(payload.containsSpoiler),
        status: 'active',
        isCurrent: true,
      });
    } catch (err) {
      if (err?.code === 11000) {
        throw new AppError(
          409,
          'DUPLICATE_REVIEW',
          'You already have an active review for this book.',
        );
      }
      throw err;
    }

    const ratingStats = await recomputeBookRatingAggregate(book._id);
    await created.populate({
      path: 'userId',
      select: 'username preferences.privacy.profileVisibility',
    });

    await maybePublishReviewActivity(user.id, book, created);

    return {
      review: sanitizeReview(created, { likedByMe: false }),
      ratingStats,
    };
  }

  async function updateReview(reviewId, userId, updates) {
    const review = await Review.findOne({ _id: reviewId, isCurrent: true, status: 'active' });
    if (!review) {
      throw new AppError(404, 'NOT_FOUND', 'Review was not found.');
    }
    if (String(review.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only edit your own reviews.');
    }

    if (updates.rating !== undefined) review.rating = updates.rating;
    if (updates.text !== undefined) review.text = cleanOptionalReviewText(updates.text);
    if (updates.containsSpoiler !== undefined) {
      review.containsSpoiler = Boolean(updates.containsSpoiler);
    }
    review.editedAt = new Date();
    await review.save();

    const ratingStats = await recomputeBookRatingAggregate(review.bookId);
    await review.populate({
      path: 'userId',
      select: 'username preferences.privacy.profileVisibility',
    });
    const likedByMe = Boolean(await ReviewLike.exists({ reviewId: review._id, userId }));

    return {
      review: sanitizeReview(review, { likedByMe }),
      ratingStats,
    };
  }

  async function deleteReview(reviewId, userId) {
    const review = await Review.findOne({ _id: reviewId, isCurrent: true });
    if (!review || review.status === 'deleted') {
      throw new AppError(404, 'NOT_FOUND', 'Review was not found.');
    }
    if (String(review.userId) !== String(userId)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only delete your own reviews.');
    }

    review.status = 'deleted';
    review.isCurrent = false;
    review.deletedAt = new Date();
    await review.save();

    await ReviewLike.deleteMany({ reviewId: review._id });
    const ratingStats = await recomputeBookRatingAggregate(review.bookId);

    return {
      deleted: true,
      reviewId: String(review._id),
      bookId: String(review.bookId),
      ratingStats,
    };
  }

  async function likeReview(reviewId, userId, { unlike = false } = {}) {
    const review = await Review.findOne({ _id: reviewId, isCurrent: true, status: 'active' });
    if (!review) {
      throw new AppError(404, 'NOT_FOUND', 'Review was not found.');
    }
    if (await isBlockedBetween(userId, review.userId)) {
      throw new AppError(403, 'FORBIDDEN', 'Cannot interact with a blocked reader’s review.');
    }

    if (unlike) {
      await ReviewLike.deleteOne({ reviewId: review._id, userId });
    } else {
      await ReviewLike.updateOne(
        { reviewId: review._id, userId },
        { $setOnInsert: { reviewId: review._id, userId } },
        { upsert: true },
      );
    }

    const likesCount = await ReviewLike.countDocuments({ reviewId: review._id });
    review.likesCount = likesCount;
    await review.save();

    return {
      reviewId: String(review._id),
      likesCount,
      likedByMe: !unlike,
    };
  }

  async function reportReview(reviewId, userId, payload) {
    const review = await Review.findOne({ _id: reviewId, isCurrent: true, status: 'active' });
    if (!review) {
      throw new AppError(404, 'NOT_FOUND', 'Review was not found.');
    }
    if (String(review.userId) === String(userId)) {
      throw new AppError(400, 'SELF_REPORT_FORBIDDEN', 'You cannot report your own review.');
    }
    if (await isBlockedBetween(userId, review.userId)) {
      throw new AppError(403, 'FORBIDDEN', 'Cannot report content from a blocked user.');
    }

    try {
      await ReviewReport.create({
        reviewId: review._id,
        reporterId: userId,
        reason: payload.reason,
        details: cleanOptionalReviewText(payload.details) ?? null,
      });
    } catch (err) {
      if (err?.code === 11000) {
        throw new AppError(409, 'ALREADY_REPORTED', 'You have already reported this review.');
      }
      throw err;
    }

    const reportCount = await ReviewReport.countDocuments({ reviewId: review._id });
    review.reportCount = reportCount;
    if (reportCount >= AUTO_HIDE_REPORT_THRESHOLD) {
      review.status = 'hidden';
    }
    await review.save();

    if (review.status === 'hidden') {
      await recomputeBookRatingAggregate(review.bookId);
    }

    return {
      reported: true,
      reviewId: String(review._id),
      reportCount,
      hidden: review.status === 'hidden',
    };
  }

  async function listUserProfileReviews(targetUserId, viewer = null, query = {}) {
    const targetUser = await User.findById(targetUserId).select('username preferences.privacy');
    if (!targetUser) {
      throw new AppError(404, 'NOT_FOUND', 'User was not found.');
    }

    const viewerId = viewer?.id || null;
    await assertProfileViewable({ viewerId, targetUser, allowSelf: true });

    const sort = 'newest';
    const limit = query.limit || 12;
    const cursorData = decodeReviewCursor(query.cursor, sort);
    const { sortSpec, cursorFilter } = buildSortAndCursorFilter(sort, cursorData);

    const baseFilter = {
      userId: targetUser._id,
      status: 'active',
      isCurrent: true,
    };
    const mongoFilter = cursorFilter ? { $and: [baseFilter, cursorFilter] } : baseFilter;

    const rawReviews = await Review.find(mongoFilter)
      .populate({ path: 'bookId', select: 'title' })
      .populate({
        path: 'userId',
        select: 'username preferences.privacy.profileVisibility',
      })
      .sort(sortSpec)
      .limit(limit + 1);

    const hasMore = rawReviews.length > limit;
    const pageDocs = hasMore ? rawReviews.slice(0, limit) : rawReviews;
    const nextCursor = hasMore ? encodeReviewCursor(pageDocs[pageDocs.length - 1], sort) : null;
    const likedSet = await attachLikedByMe(pageDocs, viewerId);

    const summaryAgg = await Review.aggregate([
      { $match: baseFilter },
      {
        $group: {
          _id: null,
          totalReviews: { $sum: 1 },
          avgRating: { $avg: '$rating' },
        },
      },
    ]);

    const totalReviews = Number(summaryAgg[0]?.totalReviews || 0);
    const averageRatingGiven = summaryAgg[0]?.avgRating
      ? Math.round(summaryAgg[0].avgRating * 100) / 100
      : 0;

    return {
      profile: {
        id: String(targetUser._id),
        username: targetUser.username,
        profileVisibility: targetUser.preferences?.privacy?.profileVisibility || 'private',
      },
      summary: {
        totalReviews,
        averageRatingGiven,
      },
      reviews: pageDocs.map((doc) =>
        sanitizeReview(doc, { likedByMe: likedSet.has(String(doc._id)) }),
      ),
      pagination: {
        limit,
        hasMore,
        nextCursor,
      },
    };
  }

  async function listBlockedUsers(userId) {
    const blocks = await UserBlock.find({ blockerId: userId })
      .populate({ path: 'blockedId', select: 'username' })
      .sort({ createdAt: -1 });

    return {
      blockedUsers: blocks
        .filter((b) => b.blockedId)
        .map((b) => ({
          id: String(b.blockedId._id),
          username: b.blockedId.username,
          blockedAt: b.createdAt ? new Date(b.createdAt).toISOString() : null,
        })),
    };
  }

  async function blockUser(blockerId, blockedUserId) {
    if (String(blockerId) === String(blockedUserId)) {
      throw new AppError(400, 'SELF_BLOCK_FORBIDDEN', 'You cannot block yourself.');
    }
    const targetExists = await User.exists({ _id: blockedUserId });
    if (!targetExists) {
      throw new AppError(404, 'NOT_FOUND', 'Target user was not found.');
    }

    await UserBlock.updateOne(
      { blockerId, blockedId: blockedUserId },
      { $setOnInsert: { blockerId, blockedId: blockedUserId } },
      { upsert: true },
    );

    await Promise.all([
      Follow.deleteMany({
        $or: [
          { followerId: blockerId, followeeId: blockedUserId },
          { followerId: blockedUserId, followeeId: blockerId },
        ],
      }),
      FollowRequest.deleteMany({
        status: 'pending',
        $or: [
          { requesterId: blockerId, targetId: blockedUserId },
          { requesterId: blockedUserId, targetId: blockerId },
        ],
      }),
    ]);

    return { blocked: true, blockedUserId: String(blockedUserId) };
  }

  async function unblockUser(blockerId, blockedUserId) {
    await UserBlock.deleteOne({ blockerId, blockedId: blockedUserId });
    return { unblocked: true, blockedUserId: String(blockedUserId) };
  }

  return {
    listBookReviews,
    createBookReview,
    updateReview,
    deleteReview,
    likeReview,
    reportReview,
    listUserProfileReviews,
    listBlockedUsers,
    blockUser,
    unblockUser,
  };
}
