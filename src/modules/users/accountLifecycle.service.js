import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { AppError } from '../../shared/utils/errors.js';
import { UserAchievement } from '../achievements/userAchievement.model.js';
import { XpTransaction } from '../achievements/xpTransaction.model.js';
import { AiUsageDaily } from '../ai/aiUsageDaily.model.js';
import { RefreshSession } from '../auth/refreshSession.model.js';
import { SubscriptionEntitlement } from '../billing/subscriptionEntitlement.model.js';
import { BookClub } from '../clubs/bookClub.model.js';
import { BuddyRead } from '../clubs/buddyRead.model.js';
import { ClubDiscussion, ClubDiscussionReply } from '../clubs/clubDiscussion.model.js';
import { ClubInvitation } from '../clubs/clubInvitation.model.js';
import { ClubMember } from '../clubs/clubMember.model.js';
import { DirectMessage } from '../clubs/directMessage.model.js';
import { ReadingRoom } from '../clubs/readingRoom.model.js';
import { EventParticipant } from '../events/eventParticipant.model.js';
import { ReadingGoal } from '../goals/goal.model.js';
import { GoalPeriodSnapshot } from '../goals/goalPeriodSnapshot.model.js';
import { ReadingPlan } from '../goals/readingPlan.model.js';
import { Note } from '../journal/note.model.js';
import { Quote } from '../journal/quote.model.js';
import { Notification } from '../notifications/notification.model.js';
import { NotificationDevice, sanitizeDevice } from '../notifications/notificationDevice.model.js';
import { NotificationOutboxJob } from '../notifications/notificationOutbox.model.js';
import { LibraryItem } from '../physicalLibrary/libraryItem.model.js';
import { Loan } from '../physicalLibrary/loan.model.js';
import { ReadingCycle } from '../reading/readingCycle.model.js';
import { ReadingOutboxEvent } from '../reading/readingOutbox.model.js';
import { ReadingSession } from '../reading/readingSession.model.js';
import { Review } from '../reviews/review.model.js';
import { ReviewLike } from '../reviews/reviewLike.model.js';
import { UserBlock } from '../reviews/userBlock.model.js';
import { Shelf } from '../shelves/shelf.model.js';
import { ShelfItem } from '../shelves/shelfItem.model.js';
import { UserBook } from '../shelves/userBook.model.js';
import { Follow } from '../social/follow.model.js';
import { FollowRequest } from '../social/followRequest.model.js';
import { Post } from '../social/post.model.js';
import { PostComment } from '../social/postComment.model.js';
import { PostReaction } from '../social/postReaction.model.js';
import { SavedPost } from '../social/savedPost.model.js';
import { UserMute } from '../social/userMute.model.js';
import { VirtualLibraryLike } from '../social/virtualLibraryLike.model.js';
import { ProcessedOutboxEvent } from '../stats/processedOutboxEvent.model.js';
import { DailyReadingStat } from '../stats/readingStat.model.js';
import { CoinTransaction } from '../store/coinTransaction.model.js';
import { UserInventory } from '../store/userInventory.model.js';
import { UserTask } from '../tasks/userTask.model.js';
import { Bookcase } from '../virtualLibrary/bookcase.model.js';
import { ShelfPlacement } from '../virtualLibrary/shelfPlacement.model.js';
import { VirtualLibrary } from '../virtualLibrary/virtualLibrary.model.js';
import { VirtualShelf } from '../virtualLibrary/virtualShelf.model.js';
import { User, sanitizeUser } from './user.model.js';

export const ACCOUNT_RETENTION_POLICY = {
  immediateDeletion: [
    'Active refresh sessions and registered push notification devices',
    'Reading notes, quotes, goals, reading plans, reading cycles, reading sessions, and reading stats',
    'Personal books, shelves, virtual libraries, physical library items, and loans',
    'Social posts, saved posts, reactions, follows, blocks, mutes, tasks, achievements, and notifications',
    'Daily AI usage counters and client-side IndexedDB offline queue/snapshots',
  ],
  anonymizedOrRetained: [
    'Shared discussion replies, comments, and direct-message thread shells are scrubbed to "[Deleted account content]" and linked only to an anonymized "Deleted Reader" tombstone ID with zero PII.',
    'Billing/subscription entitlements are canceled with external provider IDs cleared; statutory audit/webhook logs retain only de-identified reference IDs.',
  ],
};

function serializeDoc(doc) {
  if (!doc) return null;
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  if (obj._id !== undefined && obj.id === undefined) {
    obj.id = String(obj._id);
  }
  return obj;
}

/**
 * Revoke all active refresh sessions and delete all registered notification devices for a user.
 * @param {string} userId
 */
export async function revokeAllUserSessionsAndDevices(userId) {
  const user = await User.findById(userId).select('_id deletedAt');
  if (!user || user.deletedAt) {
    throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
  }

  const now = new Date();
  const [sessionResult, deviceResult] = await Promise.all([
    RefreshSession.updateMany(
      { userId, revokedAt: null },
      {
        $set: {
          revokedAt: now,
          revocationReason: 'user_revoked_all',
        },
      },
    ),
    NotificationDevice.deleteMany({ userId }),
  ]);

  return {
    revokedSessionsCount: Number(sessionResult.modifiedCount ?? 0),
    removedDevicesCount: Number(deviceResult.deletedCount ?? 0),
    revokedAt: now.toISOString(),
  };
}

/**
 * Generate a full self-service GDPR-style JSON export bundle for the authenticated user.
 * Never exports password hashes, opaque auth tokens, or raw push keys.
 * @param {string} userId
 */
export async function exportUserAccountData(userId) {
  const user = await User.findById(userId);
  if (!user || user.deletedAt) {
    throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
  }

  const [
    userBooks,
    shelves,
    shelfItems,
    virtualLibraries,
    bookcases,
    virtualShelves,
    shelfPlacements,
    physicalLibraryItems,
    loans,
    readingCycles,
    readingSessions,
    readingStats,
    notes,
    quotes,
    goals,
    readingPlans,
    reviews,
    posts,
    comments,
    savedPosts,
    follows,
    blocks,
    mutes,
    clubMemberships,
    eventParticipations,
    userTasks,
    userAchievements,
    xpTransactions,
    coinTransactions,
    inventory,
    notifications,
    devices,
    sessions,
    entitlement,
    aiUsageDaily,
  ] = await Promise.all([
    UserBook.find({ userId }).lean(),
    Shelf.find({ userId }).lean(),
    ShelfItem.find({ userId }).lean(),
    VirtualLibrary.find({ ownerId: userId }).lean(),
    Bookcase.find({ ownerId: userId }).lean(),
    VirtualShelf.find({ ownerId: userId }).lean(),
    ShelfPlacement.find({ ownerId: userId }).lean(),
    LibraryItem.find({ ownerId: userId }).lean(),
    Loan.find({ ownerId: userId }).lean(),
    ReadingCycle.find({ userId }).lean(),
    ReadingSession.find({ userId }).lean(),
    DailyReadingStat.find({ userId }).lean(),
    Note.find({ userId }).lean(),
    Quote.find({ userId }).lean(),
    ReadingGoal.find({ userId }).lean(),
    ReadingPlan.find({ userId }).lean(),
    Review.find({ userId }).lean(),
    Post.find({ authorId: userId }).lean(),
    PostComment.find({ authorId: userId }).lean(),
    SavedPost.find({ userId }).lean(),
    Follow.find({ $or: [{ followerId: userId }, { followeeId: userId }] }).lean(),
    UserBlock.find({ blockerId: userId }).lean(),
    UserMute.find({ muterId: userId }).lean(),
    ClubMember.find({ userId }).lean(),
    EventParticipant.find({ userId }).lean(),
    UserTask.find({ userId }).lean(),
    UserAchievement.find({ userId }).lean(),
    XpTransaction.find({ userId }).lean(),
    CoinTransaction.find({ userId }).lean(),
    UserInventory.find({ userId }).lean(),
    Notification.find({ userId }).lean(),
    NotificationDevice.find({ userId }).lean(),
    RefreshSession.find({ userId }).select('-tokenHash -replacedByTokenHash').lean(),
    SubscriptionEntitlement.findOne({ userId }).lean(),
    AiUsageDaily.find({ userId }).lean(),
  ]);

  return {
    exportVersion: '1.0',
    exportedAt: new Date().toISOString(),
    retentionPolicy: ACCOUNT_RETENTION_POLICY,
    account: sanitizeUser(user),
    collections: {
      userBooks: userBooks.map(serializeDoc),
      shelves: shelves.map(serializeDoc),
      shelfItems: shelfItems.map(serializeDoc),
      virtualLibraries: virtualLibraries.map(serializeDoc),
      bookcases: bookcases.map(serializeDoc),
      virtualShelves: virtualShelves.map(serializeDoc),
      shelfPlacements: shelfPlacements.map(serializeDoc),
      physicalLibraryItems: physicalLibraryItems.map(serializeDoc),
      loans: loans.map(serializeDoc),
      readingCycles: readingCycles.map(serializeDoc),
      readingSessions: readingSessions.map(serializeDoc),
      readingStats: readingStats.map(serializeDoc),
      notes: notes.map(serializeDoc),
      quotes: quotes.map(serializeDoc),
      goals: goals.map(serializeDoc),
      readingPlans: readingPlans.map(serializeDoc),
      reviews: reviews.map(serializeDoc),
      posts: posts.map(serializeDoc),
      comments: comments.map(serializeDoc),
      savedPosts: savedPosts.map(serializeDoc),
      follows: follows.map(serializeDoc),
      blocks: blocks.map(serializeDoc),
      mutes: mutes.map(serializeDoc),
      clubMemberships: clubMemberships.map(serializeDoc),
      eventParticipations: eventParticipations.map(serializeDoc),
      userTasks: userTasks.map(serializeDoc),
      userAchievements: userAchievements.map(serializeDoc),
      xpTransactions: xpTransactions.map(serializeDoc),
      coinTransactions: coinTransactions.map(serializeDoc),
      inventory: inventory.map(serializeDoc),
      notifications: notifications.map(serializeDoc),
      devices: devices.map((d) => sanitizeDevice(d)),
      sessions: sessions.map(serializeDoc),
      subscriptionEntitlement: serializeDoc(entitlement),
      aiUsageDaily: aiUsageDaily.map(serializeDoc),
    },
  };
}

/**
 * Delete personal data and anonymize shared community artifacts + user tombstone record.
 * Requires verified password and explicit confirmation phrase.
 * @param {string} userId
 * @param {{ password: string, confirmText: string }} options
 */
export async function deleteAndAnonymizeUserAccount(userId, { password, confirmText }) {
  if (confirmText !== 'DELETE') {
    throw new AppError(400, 'VALIDATION_ERROR', 'Confirmation text must be DELETE.');
  }

  const user = await User.findById(userId).select('+passwordHash');
  if (!user || user.deletedAt) {
    throw new AppError(404, 'NOT_FOUND', 'User account was not found.');
  }

  const passwordMatches = await bcrypt.compare(password, user.passwordHash);
  if (!passwordMatches) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect.');
  }

  const now = new Date();
  const objectUserId = new mongoose.Types.ObjectId(userId);

  // 1. Revoke all active sessions and delete push devices immediately
  await Promise.all([
    RefreshSession.updateMany(
      { userId, revokedAt: null },
      {
        $set: {
          revokedAt: now,
          revocationReason: 'account_deleted',
        },
      },
    ),
    NotificationDevice.deleteMany({ userId }),
  ]);

  // 2. Hard-delete private & strictly personal user records
  await Promise.all([
    Note.deleteMany({ userId }),
    Quote.deleteMany({ userId }),
    ReadingGoal.deleteMany({ userId }),
    GoalPeriodSnapshot.deleteMany({ userId }),
    ReadingPlan.deleteMany({ userId }),
    ReadingCycle.deleteMany({ userId }),
    ReadingSession.deleteMany({ userId }),
    ReadingOutboxEvent.deleteMany({ userId }),
    DailyReadingStat.deleteMany({ userId }),
    ProcessedOutboxEvent.deleteMany({ userId }),
    UserBook.deleteMany({ userId }),
    Shelf.deleteMany({ userId }),
    ShelfItem.deleteMany({ userId }),
    VirtualLibrary.deleteMany({ ownerId: userId }),
    Bookcase.deleteMany({ ownerId: userId }),
    VirtualShelf.deleteMany({ ownerId: userId }),
    ShelfPlacement.deleteMany({ ownerId: userId }),
    LibraryItem.deleteMany({ ownerId: userId }),
    Loan.deleteMany({ ownerId: userId }),
    Notification.deleteMany({ userId }),
    NotificationOutboxJob.deleteMany({ userId }),
    Follow.deleteMany({ $or: [{ followerId: userId }, { followeeId: userId }] }),
    FollowRequest.deleteMany({ $or: [{ requesterId: userId }, { targetId: userId }] }),
    UserBlock.deleteMany({ $or: [{ blockerId: userId }, { blockedId: userId }] }),
    UserMute.deleteMany({ $or: [{ muterId: userId }, { mutedId: userId }] }),
    SavedPost.deleteMany({ userId }),
    PostReaction.deleteMany({ userId }),
    ReviewLike.deleteMany({ userId }),
    VirtualLibraryLike.deleteMany({ userId }),
    UserTask.deleteMany({ userId }),
    UserAchievement.deleteMany({ userId }),
    XpTransaction.deleteMany({ userId }),
    CoinTransaction.deleteMany({ userId }),
    UserInventory.deleteMany({ userId }),
    AiUsageDaily.deleteMany({ userId }),
    EventParticipant.deleteMany({ userId }),
    ClubInvitation.deleteMany({ $or: [{ inviterId: userId }, { inviteeId: userId }] }),
    ClubMember.deleteMany({ userId }),
    ReadingRoom.updateMany({}, { $pull: { allowedUserIds: objectUserId } }),
    BuddyRead.updateMany(
      {},
      {
        $pull: {
          participants: { userId: objectUserId },
          notes: { authorId: objectUserId },
        },
      },
    ),
    Review.deleteMany({ userId }),
    Post.deleteMany({ authorId: userId }),
  ]);

  // 3. Anonymize shared conversational artifacts & scrub billing provider identifiers
  await Promise.all([
    PostComment.updateMany(
      { authorId: userId },
      { $set: { text: '[Deleted account comment]', moderationStatus: 'deleted' } },
    ),
    ClubDiscussion.updateMany(
      { authorId: userId },
      { $set: { title: '[Deleted account topic]', body: '[Deleted account topic]' } },
    ),
    ClubDiscussionReply.updateMany(
      { authorId: userId },
      { $set: { body: '[Deleted account reply]' } },
    ),
    DirectMessage.updateMany(
      { senderId: userId },
      { $set: { body: '[Deleted account message]' } },
    ),
    BookClub.updateMany(
      { ownerId: userId },
      { $set: { visibility: 'private' } },
    ),
    SubscriptionEntitlement.updateMany(
      { userId },
      {
        $set: {
          tier: 'free',
          status: 'cancelled',
          planKey: 'free',
          cancelAtPeriodEnd: true,
          cancelledAt: now,
          externalSubscriptionId: null,
          lastCheckoutId: null,
        },
      },
    ),
  ]);

  // 4. Scrub User PII and tombstone the record so tokens/credentials cannot sign back in
  user.email = `deleted+${userId}@deleted.readora.invalid`;
  user.username = 'Deleted Reader';
  user.usernameNormalized = `deleted_reader_${userId}`;
  user.passwordHash = '!DELETED_ACCOUNT!';
  user.isEmailVerified = false;
  user.emailVerificationTokenHash = null;
  user.emailVerificationExpiresAt = null;
  user.passwordResetTokenHash = null;
  user.passwordResetExpiresAt = null;
  user.preferences = {
    languages: [],
    genres: [],
    timezone: 'UTC',
    dailyMinutesGoal: 20,
    yearlyBooksGoal: 12,
    privacy: {
      profileVisibility: 'private',
      showReadingActivity: false,
    },
    appearance: {
      theme: 'light',
      reducedMotion: 'system',
    },
  };
  user.aiSettings = {
    optInEnabled: false,
    allowUserNotesContext: false,
    allowMetadataContext: false,
    hideSpoilers: true,
    privacyAcceptedAt: null,
  };
  user.accountRestriction = {
    status: 'suspended',
    reason: 'Account deleted and anonymized by user request.',
    restrictedUntil: null,
    restrictedBy: null,
    restrictedAt: now,
  };
  user.deletedAt = now;
  await user.save();

  return {
    deleted: true,
    anonymized: true,
    deletedAt: now.toISOString(),
    retentionPolicy: ACCOUNT_RETENTION_POLICY,
  };
}
