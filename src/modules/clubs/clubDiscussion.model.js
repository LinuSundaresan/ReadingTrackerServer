import mongoose from 'mongoose';

const clubDiscussionSchema = new mongoose.Schema(
  {
    clubId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BookClub',
      required: true,
      index: true,
    },
    authorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    bookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Book',
      default: null,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 160,
    },
    body: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 4000,
    },
    chapterNumber: {
      type: Number,
      min: 0,
      max: 10000,
      default: 0,
    },
    isPinned: {
      type: Boolean,
      default: false,
    },
    repliesCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    moderationStatus: {
      type: String,
      enum: ['active', 'hidden'],
      default: 'active',
      index: true,
    },
  },
  { timestamps: true },
);

clubDiscussionSchema.index({ clubId: 1, isPinned: -1, createdAt: -1 });

const clubDiscussionReplySchema = new mongoose.Schema(
  {
    discussionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ClubDiscussion',
      required: true,
      index: true,
    },
    clubId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BookClub',
      required: true,
      index: true,
    },
    authorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    body: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 2000,
    },
    chapterNumber: {
      type: Number,
      min: 0,
      max: 10000,
      default: 0,
    },
    moderationStatus: {
      type: String,
      enum: ['active', 'hidden'],
      default: 'active',
    },
  },
  { timestamps: true },
);

clubDiscussionReplySchema.index({ discussionId: 1, createdAt: 1 });

export const ClubDiscussion =
  mongoose.models.ClubDiscussion || mongoose.model('ClubDiscussion', clubDiscussionSchema);

export const ClubDiscussionReply =
  mongoose.models.ClubDiscussionReply ||
  mongoose.model('ClubDiscussionReply', clubDiscussionReplySchema);

export function sanitizeClubDiscussion(
  doc,
  { viewerId = null, viewerMaxChapter = 0, includeSpoilers = false, replies = [] } = {},
) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const authorId = String(obj.authorId?._id ?? obj.authorId);
  const author =
    obj.authorId && typeof obj.authorId === 'object' && obj.authorId.username
      ? { id: authorId, username: obj.authorId.username }
      : null;

  const chap = Number(obj.chapterNumber ?? 0);
  const isAuthor = Boolean(viewerId && authorId === String(viewerId));
  const spoilerLocked =
    chap > 0 && !includeSpoilers && !isAuthor && Number(viewerMaxChapter ?? 0) < chap;

  return {
    id: String(obj._id ?? obj.id),
    clubId: String(obj.clubId),
    authorId,
    author,
    bookId: obj.bookId ? String(obj.bookId) : null,
    title: obj.title,
    chapterNumber: chap,
    spoilerLocked,
    body: spoilerLocked ? null : obj.body,
    isPinned: Boolean(obj.isPinned),
    repliesCount: Number(obj.repliesCount ?? 0),
    moderationStatus: obj.moderationStatus,
    replies: replies.map((r) =>
      sanitizeClubReply(r, { viewerId, viewerMaxChapter, includeSpoilers }),
    ),
    createdAt: obj.createdAt ? new Date(obj.createdAt).toISOString() : null,
    updatedAt: obj.updatedAt ? new Date(obj.updatedAt).toISOString() : null,
  };
}

export function sanitizeClubReply(
  doc,
  { viewerId = null, viewerMaxChapter = 0, includeSpoilers = false } = {},
) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const authorId = String(obj.authorId?._id ?? obj.authorId);
  const author =
    obj.authorId && typeof obj.authorId === 'object' && obj.authorId.username
      ? { id: authorId, username: obj.authorId.username }
      : null;

  const chap = Number(obj.chapterNumber ?? 0);
  const isAuthor = Boolean(viewerId && authorId === String(viewerId));
  const spoilerLocked =
    chap > 0 && !includeSpoilers && !isAuthor && Number(viewerMaxChapter ?? 0) < chap;

  return {
    id: String(obj._id ?? obj.id),
    discussionId: String(obj.discussionId),
    clubId: String(obj.clubId),
    authorId,
    author,
    chapterNumber: chap,
    spoilerLocked,
    body: spoilerLocked ? null : obj.body,
    moderationStatus: obj.moderationStatus,
    createdAt: obj.createdAt ? new Date(obj.createdAt).toISOString() : null,
  };
}
