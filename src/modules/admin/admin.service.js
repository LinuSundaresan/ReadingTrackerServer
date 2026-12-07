import { runInTransaction } from '../../config/db.js';
import { AppError } from '../../shared/utils/errors.js';
import { buildPaginationMeta } from '../../shared/utils/response.js';
import { Achievement, sanitizeAchievement } from '../achievements/achievement.model.js';
import { Book, sanitizeBook } from '../catalogue/book.model.js';
import { BookEdition } from '../catalogue/bookEdition.model.js';
import { BookClub } from '../clubs/bookClub.model.js';
import { BuddyRead } from '../clubs/buddyRead.model.js';
import { ClubDiscussion } from '../clubs/clubDiscussion.model.js';
import { DirectMessage, DirectMessageReport } from '../clubs/directMessage.model.js';
import { ReadingEvent, sanitizeReadingEvent } from '../events/readingEvent.model.js';
import { sanitizePlainText } from '../journal/journalSanitizer.js';
import { Note } from '../journal/note.model.js';
import { Quote } from '../journal/quote.model.js';
import { NotificationOutboxJob } from '../notifications/notificationOutbox.model.js';
import { ReadingCycle } from '../reading/readingCycle.model.js';
import { ReadingSession } from '../reading/readingSession.model.js';
import { Review } from '../reviews/review.model.js';
import { ReviewReport } from '../reviews/reviewReport.model.js';
import { recomputeBookRatingAggregate } from '../reviews/reviews.service.js';
import { ShelfItem } from '../shelves/shelfItem.model.js';
import { UserBook } from '../shelves/userBook.model.js';
import { Post } from '../social/post.model.js';
import { PostComment } from '../social/postComment.model.js';
import { SocialReport } from '../social/socialReport.model.js';
import { LibraryTheme, sanitizeLibraryTheme } from '../store/libraryTheme.model.js';
import { RewardRule, sanitizeRewardRule } from '../store/rewardRule.model.js';
import { TaskTemplate, sanitizeTaskTemplate } from '../tasks/taskTemplate.model.js';
import { User, sanitizeUser } from '../users/user.model.js';
import { ShelfPlacement } from '../virtualLibrary/shelfPlacement.model.js';
import { AdminAuditLog, redactAuditFields, sanitizeAuditLog } from './adminAuditLog.model.js';
import { NotificationCampaign, sanitizeCampaign } from './notificationCampaign.model.js';

export function createAdminService({ notificationsService } = {}) {
  async function recordAudit({
    actor,
    action,
    targetType,
    targetId,
    summary,
    beforeState = null,
    afterState = null,
    metadata = null,
  }) {
    return AdminAuditLog.create({
      actorId: actor.id,
      actorUsername: actor.username || 'admin',
      action,
      targetType,
      targetId: String(targetId),
      summary: sanitizePlainText(summary),
      beforeState: redactAuditFields(beforeState),
      afterState: redactAuditFields(afterState),
      metadata: redactAuditFields(metadata),
    });
  }

  async function getDashboardMetrics() {
    const [
      totalUsers,
      restrictedUsers,
      suspendedUsers,
      totalBooks,
      pendingBooks,
      totalEditions,
      totalSessions,
      activeEvents,
      activeClubs,
      reviewReportsCount,
      socialReportsCount,
      dmReportsCount,
      hiddenReviews,
      hiddenPosts,
      hiddenComments,
      hiddenMessages,
      pendingOutbox,
      deadLetterOutbox,
    ] = await Promise.all([
      User.countDocuments({}),
      User.countDocuments({ 'accountRestriction.status': 'restricted' }),
      User.countDocuments({ 'accountRestriction.status': 'suspended' }),
      Book.countDocuments({ mergedIntoBookId: null }),
      Book.countDocuments({ reviewStatus: 'pending_review', mergedIntoBookId: null }),
      BookEdition.countDocuments({}),
      ReadingSession.countDocuments({ status: 'completed', isDeleted: false }),
      ReadingEvent.countDocuments({ status: 'active' }),
      BookClub.countDocuments({ status: 'active' }),
      ReviewReport.countDocuments({}),
      SocialReport.countDocuments({}),
      DirectMessageReport.countDocuments({}),
      Review.countDocuments({ status: 'hidden' }),
      Post.countDocuments({ moderationStatus: 'hidden' }),
      PostComment.countDocuments({ moderationStatus: 'hidden' }),
      DirectMessage.countDocuments({ moderationStatus: 'hidden' }),
      NotificationOutboxJob.countDocuments({ status: 'pending' }),
      NotificationOutboxJob.countDocuments({ status: 'dead_letter' }),
    ]);

    return {
      metrics: {
        users: { total: totalUsers, restricted: restrictedUsers, suspended: suspendedUsers },
        catalogue: { totalBooks, pendingReviewBooks: pendingBooks, totalEditions },
        community: {
          completedSessions: totalSessions,
          activeEvents,
          activeClubs,
        },
        moderation: {
          openReportsTotal: reviewReportsCount + socialReportsCount + dmReportsCount,
          reportsByType: {
            review: reviewReportsCount,
            social: socialReportsCount,
            message: dmReportsCount,
          },
          hiddenContent: {
            reviews: hiddenReviews,
            posts: hiddenPosts,
            comments: hiddenComments,
            messages: hiddenMessages,
          },
        },
        notificationsOutbox: {
          pending: pendingOutbox,
          deadLetter: deadLetterOutbox,
        },
      },
    };
  }

  async function listUsers({ q = '', restrictionStatus = 'all', page = 1, limit = 20 } = {}) {
    const filter = {};
    if (q && q.trim()) {
      const safeRegex = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ username: safeRegex }, { email: safeRegex }];
    }
    if (restrictionStatus && restrictionStatus !== 'all') {
      filter['accountRestriction.status'] = restrictionStatus;
    }

    const total = await User.countDocuments(filter);
    const docs = await User.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit);

    return {
      users: docs.map(sanitizeUser),
      pagination: buildPaginationMeta({ page, limit, total }),
    };
  }

  async function updateUserRestriction(targetUserId, actor, payload) {
    if (String(targetUserId) === String(actor.id)) {
      throw new AppError(400, 'SELF_ACTION_FORBIDDEN', 'Admins cannot restrict or suspend themselves.');
    }

    const user = await User.findById(targetUserId);
    if (!user) {
      throw new AppError(404, 'NOT_FOUND', 'Target user was not found.');
    }

    const beforeState = {
      status: user.accountRestriction?.status || 'active',
      reason: user.accountRestriction?.reason ?? null,
      restrictedUntil: user.accountRestriction?.restrictedUntil ?? null,
    };

    user.accountRestriction = {
      status: payload.status,
      reason:
        payload.status === 'active'
          ? null
          : payload.reason
            ? sanitizePlainText(payload.reason)
            : 'Moderation restriction applied by admin',
      restrictedUntil:
        payload.status === 'active' || !payload.restrictedUntil
          ? null
          : new Date(payload.restrictedUntil),
      restrictedBy: payload.status === 'active' ? null : actor.id,
      restrictedAt: payload.status === 'active' ? null : new Date(),
    };
    await user.save();

    const afterState = {
      status: user.accountRestriction.status,
      reason: user.accountRestriction.reason,
      restrictedUntil: user.accountRestriction.restrictedUntil,
    };

    await recordAudit({
      actor,
      action: 'user_restriction_updated',
      targetType: 'User',
      targetId: String(user._id),
      summary: `Updated account restriction for ${user.username}: ${beforeState.status} -> ${afterState.status}`,
      beforeState,
      afterState,
    });

    return { user: sanitizeUser(user) };
  }

  async function mergeCatalogueBooks({ sourceBookId, targetBookId, dryRun = true }, actor) {
    const [sourceBook, targetBook] = await Promise.all([
      Book.findById(sourceBookId),
      Book.findById(targetBookId),
    ]);
    if (!sourceBook || !targetBook) {
      throw new AppError(404, 'BOOK_NOT_FOUND', 'Source or target book was not found.');
    }
    if (sourceBook.mergedIntoBookId) {
      throw new AppError(409, 'ALREADY_MERGED', 'Source book has already been merged.');
    }
    if (targetBook.mergedIntoBookId) {
      throw new AppError(409, 'INVALID_TARGET', 'Target book itself has been merged into another work.');
    }

    const [
      editionsCount,
      sourceUserBooks,
      cyclesCount,
      sessionsCount,
      sourceReviews,
      notesCount,
      quotesCount,
      postsCount,
      discussionsCount,
      clubsCount,
      buddyReadsCount,
    ] = await Promise.all([
      BookEdition.countDocuments({ bookId: sourceBook._id }),
      UserBook.find({ bookId: sourceBook._id }),
      ReadingCycle.countDocuments({ bookId: sourceBook._id }),
      ReadingSession.countDocuments({ bookId: sourceBook._id }),
      Review.find({ bookId: sourceBook._id }),
      Note.countDocuments({ bookId: sourceBook._id }),
      Quote.countDocuments({ bookId: sourceBook._id }),
      Post.countDocuments({ bookId: sourceBook._id }),
      ClubDiscussion.countDocuments({ bookId: sourceBook._id }),
      BookClub.countDocuments({ featuredBookId: sourceBook._id }),
      BuddyRead.countDocuments({ bookId: sourceBook._id }),
    ]);

    const sourceUserIds = sourceUserBooks.map((ub) => ub.userId);
    const conflictingUserBooksCount = sourceUserIds.length
      ? await UserBook.countDocuments({ bookId: targetBook._id, userId: { $in: sourceUserIds } })
      : 0;

    const currentSourceReviewerIds = sourceReviews
      .filter((r) => r.isCurrent)
      .map((r) => r.userId);
    const conflictingCurrentReviewsCount = currentSourceReviewerIds.length
      ? await Review.countDocuments({
          bookId: targetBook._id,
          userId: { $in: currentSourceReviewerIds },
          isCurrent: true,
        })
      : 0;

    const impactSummary = {
      sourceBookId: String(sourceBook._id),
      sourceTitle: sourceBook.title,
      targetBookId: String(targetBook._id),
      targetTitle: targetBook.title,
      dryRun: Boolean(dryRun),
      counts: {
        editions: editionsCount,
        userBooks: sourceUserBooks.length,
        userBookDuplicatesToMerge: conflictingUserBooksCount,
        readingCycles: cyclesCount,
        readingSessions: sessionsCount,
        reviews: sourceReviews.length,
        currentReviewConflicts: conflictingCurrentReviewsCount,
        notes: notesCount,
        quotes: quotesCount,
        posts: postsCount,
        clubDiscussions: discussionsCount,
        bookClubs: clubsCount,
        buddyReads: buddyReadsCount,
      },
    };

    if (dryRun) {
      return impactSummary;
    }

    await runInTransaction(async (mongoSession) => {
      // 1. Re-point BookEdition records cleanly
      await BookEdition.updateMany(
        { bookId: sourceBook._id },
        { $set: { bookId: targetBook._id } },
        { session: mongoSession },
      );

      // 2. Deduplicate & migrate UserBook records + child ShelfItem / ShelfPlacement refs
      for (const sUb of sourceUserBooks) {
        const targetUb = await UserBook.findOne({
          userId: sUb.userId,
          bookId: targetBook._id,
        }).session(mongoSession);

        if (!targetUb) {
          await UserBook.updateOne(
            { _id: sUb._id },
            { $set: { bookId: targetBook._id } },
            { session: mongoSession },
          );
        } else {
          await ReadingCycle.updateMany(
            { userBookId: sUb._id },
            { $set: { userBookId: targetUb._id, bookId: targetBook._id } },
            { session: mongoSession },
          );
          await Note.updateMany(
            { userBookId: sUb._id },
            { $set: { userBookId: targetUb._id, bookId: targetBook._id } },
            { session: mongoSession },
          );
          await Quote.updateMany(
            { userBookId: sUb._id },
            { $set: { userBookId: targetUb._id, bookId: targetBook._id } },
            { session: mongoSession },
          );
          await ShelfPlacement.updateMany(
            { userBookId: sUb._id },
            { $set: { userBookId: targetUb._id } },
            { session: mongoSession },
          );

          const srcShelfItems = await ShelfItem.find({ userBookId: sUb._id }).session(mongoSession);
          for (const si of srcShelfItems) {
            const existsOnShelf = await ShelfItem.exists({
              shelfId: si.shelfId,
              userBookId: targetUb._id,
            }).session(mongoSession);
            if (existsOnShelf) {
              await ShelfItem.deleteOne({ _id: si._id }, { session: mongoSession });
            } else {
              await ShelfItem.updateOne(
                { _id: si._id },
                { $set: { userBookId: targetUb._id } },
                { session: mongoSession },
              );
            }
          }

          targetUb.completedCyclesCount =
            Number(targetUb.completedCyclesCount || 0) + Number(sUb.completedCyclesCount || 0);
          await targetUb.save({ session: mongoSession });
          await UserBook.deleteOne({ _id: sUb._id }, { session: mongoSession });
        }
      }

      // 3. Re-point remaining direct bookId references
      await Promise.all([
        ReadingCycle.updateMany(
          { bookId: sourceBook._id },
          { $set: { bookId: targetBook._id } },
          { session: mongoSession },
        ),
        ReadingSession.updateMany(
          { bookId: sourceBook._id },
          { $set: { bookId: targetBook._id } },
          { session: mongoSession },
        ),
        Note.updateMany(
          { bookId: sourceBook._id },
          { $set: { bookId: targetBook._id } },
          { session: mongoSession },
        ),
        Quote.updateMany(
          { bookId: sourceBook._id },
          { $set: { bookId: targetBook._id } },
          { session: mongoSession },
        ),
        Post.updateMany(
          { bookId: sourceBook._id },
          { $set: { bookId: targetBook._id } },
          { session: mongoSession },
        ),
        ClubDiscussion.updateMany(
          { bookId: sourceBook._id },
          { $set: { bookId: targetBook._id } },
          { session: mongoSession },
        ),
        BookClub.updateMany(
          { featuredBookId: sourceBook._id },
          { $set: { featuredBookId: targetBook._id } },
          { session: mongoSession },
        ),
        BuddyRead.updateMany(
          { bookId: sourceBook._id },
          { $set: { bookId: targetBook._id } },
          { session: mongoSession },
        ),
      ]);

      // 4. Deduplicate & migrate Review records safely under unique `{ userId, bookId, isCurrent: true }`
      for (const rev of sourceReviews) {
        if (rev.isCurrent) {
          const conflict = await Review.exists({
            userId: rev.userId,
            bookId: targetBook._id,
            isCurrent: true,
          }).session(mongoSession);
          if (conflict) {
            await Review.updateOne(
              { _id: rev._id },
              { $set: { bookId: targetBook._id, isCurrent: false } },
              { session: mongoSession },
            );
            continue;
          }
        }
        await Review.updateOne(
          { _id: rev._id },
          { $set: { bookId: targetBook._id } },
          { session: mongoSession },
        );
      }

      // 5. Mark sourceBook merged & rejected from new listings
      await Book.updateOne(
        { _id: sourceBook._id },
        {
          $set: {
            reviewStatus: 'rejected',
            mergedIntoBookId: targetBook._id,
            reviewNote: `Merged into "${targetBook.title}"`,
            reviewedBy: actor.id,
            reviewedAt: new Date(),
          },
        },
        { session: mongoSession },
      );
    });

    await recomputeBookRatingAggregate(targetBook._id);

    await recordAudit({
      actor,
      action: 'catalogue_merge',
      targetType: 'Book',
      targetId: String(targetBook._id),
      summary: `Merged book "${sourceBook.title}" (${String(sourceBook._id)}) into "${targetBook.title}"`,
      beforeState: { sourceBookId: String(sourceBook._id), reviewStatus: sourceBook.reviewStatus },
      afterState: {
        targetBookId: String(targetBook._id),
        sourceMergedIntoBookId: String(targetBook._id),
      },
      metadata: impactSummary.counts,
    });

    const refreshedTarget = await Book.findById(targetBook._id);
    return {
      ...impactSummary,
      merged: true,
      targetBook: sanitizeBook(refreshedTarget),
    };
  }

  async function listReportsQueue({ type = 'all', page = 1, limit = 20 } = {}) {
    const items = [];

    if (type === 'all' || type === 'review') {
      const reviewReports = await ReviewReport.find({})
        .populate({ path: 'reporterId', select: 'username' })
        .populate({ path: 'reviewId', select: 'text rating status userId bookId' })
        .sort({ createdAt: -1 })
        .limit(100);

      for (const r of reviewReports) {
        if (!r.reviewId) continue;
        items.push({
          reportId: String(r._id),
          targetType: 'review',
          targetId: String(r.reviewId._id ?? r.reviewId),
          reason: r.reason,
          details: r.details ?? null,
          reporterUsername: r.reporterId?.username || 'Reader',
          targetStatus: r.reviewId.status,
          snippet: r.reviewId.text || `Rating: ${r.reviewId.rating}/5`,
          createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
        });
      }
    }

    if (type === 'all' || type === 'post' || type === 'comment') {
      const socialFilter =
        type === 'post' ? { targetType: 'post' } : type === 'comment' ? { targetType: 'comment' } : {};
      const socialReports = await SocialReport.find(socialFilter)
        .populate({ path: 'reporterId', select: 'username' })
        .sort({ createdAt: -1 })
        .limit(100);

      const postIds = socialReports.filter((s) => s.targetType === 'post').map((s) => s.targetId);
      const commentIds = socialReports
        .filter((s) => s.targetType === 'comment')
        .map((s) => s.targetId);
      const [posts, comments] = await Promise.all([
        postIds.length ? Post.find({ _id: { $in: postIds } }).select('text moderationStatus') : [],
        commentIds.length
          ? PostComment.find({ _id: { $in: commentIds } }).select('text moderationStatus')
          : [],
      ]);
      const postMap = new Map(posts.map((p) => [String(p._id), p]));
      const commentMap = new Map(comments.map((c) => [String(c._id), c]));

      for (const sr of socialReports) {
        const target =
          sr.targetType === 'post'
            ? postMap.get(String(sr.targetId))
            : commentMap.get(String(sr.targetId));
        if (!target) continue;
        items.push({
          reportId: String(sr._id),
          targetType: sr.targetType,
          targetId: String(sr.targetId),
          reason: sr.reason,
          details: sr.details ?? null,
          reporterUsername: sr.reporterId?.username || 'Reader',
          targetStatus: target.moderationStatus,
          snippet: target.text,
          createdAt: sr.createdAt ? new Date(sr.createdAt).toISOString() : null,
        });
      }
    }

    if (type === 'all' || type === 'message') {
      const dmReports = await DirectMessageReport.find({})
        .populate({ path: 'reporterId', select: 'username' })
        .populate({ path: 'messageId', select: 'body moderationStatus' })
        .sort({ createdAt: -1 })
        .limit(100);

      for (const dr of dmReports) {
        if (!dr.messageId) continue;
        items.push({
          reportId: String(dr._id),
          targetType: 'message',
          targetId: String(dr.messageId._id ?? dr.messageId),
          reason: dr.reason,
          details: dr.details ?? null,
          reporterUsername: dr.reporterId?.username || 'Reader',
          targetStatus: dr.messageId.moderationStatus,
          snippet: dr.messageId.body,
          createdAt: dr.createdAt ? new Date(dr.createdAt).toISOString() : null,
        });
      }
    }

    items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const start = (page - 1) * limit;
    const paged = items.slice(start, start + limit);

    return {
      reports: paged,
      pagination: buildPaginationMeta({ page, limit, total: items.length }),
    };
  }

  async function moderateTarget({ targetType, targetId, action, reason = null }, actor) {
    const nextStatus = action === 'hide' ? 'hidden' : 'active';
    let beforeStatus = null;

    if (targetType === 'review') {
      const rev = await Review.findById(targetId);
      if (!rev) throw new AppError(404, 'NOT_FOUND', 'Review was not found.');
      beforeStatus = rev.status;
      rev.status = nextStatus;
      await rev.save();
      await recomputeBookRatingAggregate(rev.bookId);
    } else if (targetType === 'post') {
      const post = await Post.findById(targetId);
      if (!post) throw new AppError(404, 'NOT_FOUND', 'Post was not found.');
      beforeStatus = post.moderationStatus;
      post.moderationStatus = nextStatus;
      await post.save();
    } else if (targetType === 'comment') {
      const comment = await PostComment.findById(targetId);
      if (!comment) throw new AppError(404, 'NOT_FOUND', 'Comment was not found.');
      beforeStatus = comment.moderationStatus;
      comment.moderationStatus = nextStatus;
      await comment.save();
      const activeCount = await PostComment.countDocuments({
        postId: comment.postId,
        moderationStatus: 'active',
      });
      await Post.updateOne({ _id: comment.postId }, { $set: { commentsCount: activeCount } });
    } else if (targetType === 'message') {
      const msg = await DirectMessage.findById(targetId);
      if (!msg) throw new AppError(404, 'NOT_FOUND', 'Message was not found.');
      beforeStatus = msg.moderationStatus;
      msg.moderationStatus = nextStatus;
      await msg.save();
    }

    await recordAudit({
      actor,
      action: `moderate_${targetType}_${action}`,
      targetType,
      targetId: String(targetId),
      summary: `${action === 'hide' ? 'Hid' : 'Restored'} ${targetType} ${String(targetId)}${reason ? ` (${reason})` : ''}`,
      beforeState: { status: beforeStatus },
      afterState: { status: nextStatus, reason: reason || null },
    });

    return { targetType, targetId: String(targetId), status: nextStatus };
  }

  async function listManagementCatalogs() {
    const [tasks, achievements, rewardRules, themes, events] = await Promise.all([
      TaskTemplate.find({}).sort({ period: 1, key: 1 }),
      Achievement.find({}).sort({ category: 1, threshold: 1 }),
      RewardRule.find({}).sort({ sourceType: 1, key: 1 }),
      LibraryTheme.find({}).sort({ sortOrder: 1 }),
      ReadingEvent.find({}).sort({ createdAt: -1 }).limit(50),
    ]);

    return {
      tasks: tasks.map(sanitizeTaskTemplate),
      achievements: achievements.map(sanitizeAchievement),
      rewardRules: rewardRules.map(sanitizeRewardRule),
      themes: themes.map(sanitizeLibraryTheme),
      events: events.map((e) => sanitizeReadingEvent(e)),
    };
  }

  async function createTaskTemplate(payload, actor) {
    try {
      const doc = await TaskTemplate.create({
        key: payload.key,
        title: sanitizePlainText(payload.title),
        description: sanitizePlainText(payload.description),
        criterionType: payload.criterionType,
        period: payload.period,
        difficultyTargets: payload.difficultyTargets,
        rewardXp: payload.rewardXp,
        active: payload.active,
        version: 1,
      });

      await recordAudit({
        actor,
        action: 'task_template_created',
        targetType: 'TaskTemplate',
        targetId: String(doc._id),
        summary: `Created task template ${doc.key}`,
        beforeState: null,
        afterState: sanitizeTaskTemplate(doc),
      });

      return { task: sanitizeTaskTemplate(doc) };
    } catch (err) {
      if (err?.code === 11000) {
        throw new AppError(409, 'DUPLICATE_KEY', 'Task template key already exists.');
      }
      throw err;
    }
  }

  async function updateTaskTemplate(id, updates, actor) {
    const doc = await TaskTemplate.findById(id);
    if (!doc) throw new AppError(404, 'NOT_FOUND', 'Task template was not found.');

    const beforeState = sanitizeTaskTemplate(doc);
    if (updates.title !== undefined) doc.title = sanitizePlainText(updates.title);
    if (updates.description !== undefined) doc.description = sanitizePlainText(updates.description);
    if (updates.difficultyTargets !== undefined) doc.difficultyTargets = updates.difficultyTargets;
    if (updates.rewardXp !== undefined) doc.rewardXp = updates.rewardXp;
    if (updates.active !== undefined) doc.active = updates.active;
    doc.version = Number(doc.version || 1) + 1;
    await doc.save();

    const afterState = sanitizeTaskTemplate(doc);
    await recordAudit({
      actor,
      action: 'task_template_updated',
      targetType: 'TaskTemplate',
      targetId: String(doc._id),
      summary: `Updated task template ${doc.key}`,
      beforeState,
      afterState,
    });

    return { task: afterState };
  }

  async function createAchievement(payload, actor) {
    try {
      const doc = await Achievement.create({
        key: payload.key,
        title: sanitizePlainText(payload.title),
        description: sanitizePlainText(payload.description),
        category: payload.category,
        tier: payload.tier,
        metricType: payload.metricType,
        threshold: payload.threshold,
        xpReward: payload.xpReward,
        active: payload.active,
      });

      await recordAudit({
        actor,
        action: 'achievement_created',
        targetType: 'Achievement',
        targetId: String(doc._id),
        summary: `Created achievement ${doc.key}`,
        beforeState: null,
        afterState: sanitizeAchievement(doc),
      });

      return { achievement: sanitizeAchievement(doc) };
    } catch (err) {
      if (err?.code === 11000) {
        throw new AppError(409, 'DUPLICATE_KEY', 'Achievement key already exists.');
      }
      throw err;
    }
  }

  async function updateAchievement(id, updates, actor) {
    const doc = await Achievement.findById(id);
    if (!doc) throw new AppError(404, 'NOT_FOUND', 'Achievement was not found.');

    const beforeState = sanitizeAchievement(doc);
    if (updates.title !== undefined) doc.title = sanitizePlainText(updates.title);
    if (updates.description !== undefined) doc.description = sanitizePlainText(updates.description);
    if (updates.threshold !== undefined) doc.threshold = updates.threshold;
    if (updates.xpReward !== undefined) doc.xpReward = updates.xpReward;
    if (updates.active !== undefined) doc.active = updates.active;
    await doc.save();

    const afterState = sanitizeAchievement(doc);
    await recordAudit({
      actor,
      action: 'achievement_updated',
      targetType: 'Achievement',
      targetId: String(doc._id),
      summary: `Updated achievement ${doc.key}`,
      beforeState,
      afterState,
    });

    return { achievement: afterState };
  }

  async function updateRewardRule(id, updates, actor) {
    const doc = await RewardRule.findById(id);
    if (!doc) throw new AppError(404, 'NOT_FOUND', 'Reward rule was not found.');

    const beforeState = sanitizeRewardRule(doc);
    if (updates.title !== undefined) doc.title = sanitizePlainText(updates.title);
    if (updates.coins !== undefined) doc.coins = updates.coins;
    if (updates.description !== undefined) doc.description = sanitizePlainText(updates.description);
    if (updates.active !== undefined) doc.active = updates.active;
    await doc.save();

    const afterState = sanitizeRewardRule(doc);
    await recordAudit({
      actor,
      action: 'reward_rule_updated',
      targetType: 'RewardRule',
      targetId: String(doc._id),
      summary: `Updated reward rule ${doc.key}`,
      beforeState,
      afterState,
    });

    return { rewardRule: afterState };
  }

  async function updateTheme(id, updates, actor) {
    const doc = await LibraryTheme.findById(id);
    if (!doc) throw new AppError(404, 'NOT_FOUND', 'Library theme was not found.');

    const beforeState = sanitizeLibraryTheme(doc);
    if (updates.name !== undefined) doc.name = sanitizePlainText(updates.name);
    if (updates.description !== undefined) doc.description = sanitizePlainText(updates.description);
    if (updates.priceCoins !== undefined) doc.priceCoins = updates.priceCoins;
    if (updates.active !== undefined) doc.active = updates.active;
    await doc.save();

    const afterState = sanitizeLibraryTheme(doc);
    await recordAudit({
      actor,
      action: 'theme_updated',
      targetType: 'LibraryTheme',
      targetId: String(doc._id),
      summary: `Updated theme ${doc.key}`,
      beforeState,
      afterState,
    });

    return { theme: afterState };
  }

  async function updateAdminEvent(id, updates, actor) {
    const doc = await ReadingEvent.findById(id);
    if (!doc) throw new AppError(404, 'NOT_FOUND', 'Reading event was not found.');

    const beforeState = { status: doc.status, visibility: doc.visibility };
    if (updates.status !== undefined) {
      doc.status = updates.status;
      if (updates.status === 'cancelled') {
        doc.cancelledAt = new Date();
        doc.cancellationReason = 'Cancelled by admin';
      }
    }
    if (updates.visibility !== undefined) doc.visibility = updates.visibility;
    await doc.save();

    const afterState = { status: doc.status, visibility: doc.visibility };
    await recordAudit({
      actor,
      action: 'event_updated',
      targetType: 'ReadingEvent',
      targetId: String(doc._id),
      summary: `Admin updated event ${doc.title}`,
      beforeState,
      afterState,
    });

    return { event: sanitizeReadingEvent(doc) };
  }

  // --- Notification Campaigns (Draft -> Preview -> Approve -> Dispatch) ---
  function buildAudienceFilter(targetAudience) {
    const filter = {
      'accountRestriction.status': { $ne: 'suspended' },
    };
    if (targetAudience?.scope === 'language' && targetAudience?.language) {
      filter['preferences.languages'] = targetAudience.language;
    }
    return filter;
  }

  async function listCampaigns() {
    const docs = await NotificationCampaign.find({}).sort({ createdAt: -1 }).limit(50);
    return { campaigns: docs.map(sanitizeCampaign) };
  }

  async function createCampaign(payload, actor) {
    const created = await NotificationCampaign.create({
      title: sanitizePlainText(payload.title),
      body: sanitizePlainText(payload.body),
      category: payload.category,
      actionUrl: payload.actionUrl || null,
      targetAudience: payload.targetAudience || { scope: 'all_active', language: null },
      status: 'draft',
      createdBy: actor.id,
    });

    await recordAudit({
      actor,
      action: 'campaign_created',
      targetType: 'NotificationCampaign',
      targetId: String(created._id),
      summary: `Created draft notification campaign "${created.title}"`,
      beforeState: null,
      afterState: sanitizeCampaign(created),
    });

    return { campaign: sanitizeCampaign(created) };
  }

  async function previewCampaign(campaignId, actor) {
    const campaign = await NotificationCampaign.findById(campaignId);
    if (!campaign) throw new AppError(404, 'NOT_FOUND', 'Campaign was not found.');

    const beforeState = { status: campaign.status, estimatedRecipientsCount: campaign.estimatedRecipientsCount };
    const filter = buildAudienceFilter(campaign.targetAudience);
    const estimatedCount = await User.countDocuments(filter);

    campaign.estimatedRecipientsCount = estimatedCount;
    campaign.previewedAt = new Date();
    if (campaign.status === 'draft') {
      campaign.status = 'previewed';
    }
    await campaign.save();

    await recordAudit({
      actor,
      action: 'campaign_previewed',
      targetType: 'NotificationCampaign',
      targetId: String(campaign._id),
      summary: `Previewed campaign "${campaign.title}" (${estimatedCount} estimated recipients)`,
      beforeState,
      afterState: { status: campaign.status, estimatedRecipientsCount: estimatedCount },
    });

    return { campaign: sanitizeCampaign(campaign) };
  }

  async function approveCampaign(campaignId, actor) {
    const campaign = await NotificationCampaign.findById(campaignId);
    if (!campaign) throw new AppError(404, 'NOT_FOUND', 'Campaign was not found.');
    if (campaign.status === 'dispatched') {
      throw new AppError(409, 'ALREADY_DISPATCHED', 'Dispatched campaigns cannot be re-approved.');
    }

    const beforeState = { status: campaign.status };
    const filter = buildAudienceFilter(campaign.targetAudience);
    campaign.estimatedRecipientsCount = await User.countDocuments(filter);
    campaign.status = 'approved';
    campaign.approvedBy = actor.id;
    campaign.approvedAt = new Date();
    await campaign.save();

    await recordAudit({
      actor,
      action: 'campaign_approved',
      targetType: 'NotificationCampaign',
      targetId: String(campaign._id),
      summary: `Approved campaign "${campaign.title}" for ${campaign.estimatedRecipientsCount} recipients`,
      beforeState,
      afterState: { status: campaign.status, approvedBy: actor.id },
    });

    return { campaign: sanitizeCampaign(campaign) };
  }

  async function dispatchCampaign(campaignId, actor) {
    const campaign = await NotificationCampaign.findById(campaignId);
    if (!campaign) throw new AppError(404, 'NOT_FOUND', 'Campaign was not found.');
    if (campaign.status !== 'approved') {
      throw new AppError(
        409,
        'APPROVAL_REQUIRED',
        'Campaign must be previewed and explicitly approved before dispatch.',
      );
    }

    const recipients = await User.find(buildAudienceFilter(campaign.targetAudience)).select('_id');
    let enqueuedCount = 0;

    if (notificationsService) {
      for (const recipient of recipients) {
        const res = await notificationsService.enqueueNotification({
          userId: recipient._id,
          category: campaign.category,
          sourceType: 'NotificationCampaign',
          sourceId: String(campaign._id),
          dedupKey: `campaign:${String(campaign._id)}:${String(recipient._id)}`,
          title: campaign.title,
          body: campaign.body,
          actionUrl: campaign.actionUrl,
          scheduledFor: new Date(),
        });
        if (res?.enqueued) enqueuedCount += 1;
      }
      await notificationsService.processOutboxBatch({ limit: Math.max(25, recipients.length) });
    }

    const beforeState = { status: campaign.status };
    campaign.status = 'dispatched';
    campaign.dispatchedAt = new Date();
    campaign.dispatchedCount = enqueuedCount;
    await campaign.save();

    await recordAudit({
      actor,
      action: 'campaign_dispatched',
      targetType: 'NotificationCampaign',
      targetId: String(campaign._id),
      summary: `Dispatched campaign "${campaign.title}" to ${enqueuedCount} recipients`,
      beforeState,
      afterState: { status: 'dispatched', dispatchedCount: enqueuedCount },
    });

    return { campaign: sanitizeCampaign(campaign) };
  }

  async function listAuditLogs({ action = '', targetType = '', page = 1, limit = 25 } = {}) {
    const filter = {};
    if (action) filter.action = action;
    if (targetType) filter.targetType = targetType;

    const total = await AdminAuditLog.countDocuments(filter);
    const docs = await AdminAuditLog.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit);

    return {
      logs: docs.map(sanitizeAuditLog),
      pagination: buildPaginationMeta({ page, limit, total }),
    };
  }

  return {
    getDashboardMetrics,
    listUsers,
    updateUserRestriction,
    mergeCatalogueBooks,
    listReportsQueue,
    moderateTarget,
    listManagementCatalogs,
    createTaskTemplate,
    updateTaskTemplate,
    createAchievement,
    updateAchievement,
    updateRewardRule,
    updateTheme,
    updateAdminEvent,
    listCampaigns,
    createCampaign,
    previewCampaign,
    approveCampaign,
    dispatchCampaign,
    listAuditLogs,
  };
}
