import mongoose from 'mongoose';

export const POST_TYPES = ['text', 'finished_book', 'milestone', 'review'];
export const POST_AUDIENCES = ['public', 'followers', 'private'];
export const MODERATION_STATUSES = ['active', 'hidden', 'deleted'];

const attachmentSchema = new mongoose.Schema(
  {
    url: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    alt: {
      type: String,
      default: '',
      trim: true,
      maxlength: 200,
    },
    mimeType: {
      type: String,
      enum: ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'],
      default: 'image/jpeg',
    },
    sizeBytes: {
      type: Number,
      default: 0,
      min: 0,
      max: 2 * 1024 * 1024,
    },
  },
  { _id: false },
);

const postSchema = new mongoose.Schema(
  {
    authorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: POST_TYPES,
      default: 'text',
      index: true,
    },
    audience: {
      type: String,
      enum: POST_AUDIENCES,
      default: 'public',
      index: true,
    },
    text: {
      type: String,
      default: null,
      trim: true,
      maxlength: 3000,
    },
    attachments: {
      type: [attachmentSchema],
      default: [],
    },
    bookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Book',
      default: null,
      index: true,
    },
    reviewId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Review',
      default: null,
    },
    achievementKey: {
      type: String,
      default: null,
      trim: true,
      maxlength: 80,
    },
    metadata: {
      bookTitle: { type: String, default: null },
      rating: { type: Number, default: null },
      containsSpoiler: { type: Boolean, default: false },
      badgeTitle: { type: String, default: null },
      badgeKey: { type: String, default: null },
    },
    activityKey: {
      type: String,
      default: null,
      trim: true,
      maxlength: 160,
    },
    moderationStatus: {
      type: String,
      enum: MODERATION_STATUSES,
      default: 'active',
      index: true,
    },
    reportCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    reactionsCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    reactionBreakdown: {
      like: { type: Number, default: 0, min: 0 },
      celebrate: { type: Number, default: 0, min: 0 },
      insightful: { type: Number, default: 0, min: 0 },
      love: { type: Number, default: 0, min: 0 },
    },
    commentsCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true },
);

postSchema.index({ createdAt: -1, _id: -1 });
postSchema.index({ moderationStatus: 1, audience: 1, createdAt: -1, _id: -1 });
postSchema.index({ authorId: 1, moderationStatus: 1, createdAt: -1, _id: -1 });
postSchema.index(
  { authorId: 1, activityKey: 1 },
  {
    unique: true,
    partialFilterExpression: { activityKey: { $type: 'string' } },
  },
);

export function sanitizePost(doc, { myReaction = null, savedByMe = false } = {}) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const authorPopulated =
    typeof src.authorId === 'object' && src.authorId !== null && src.authorId.username;
  const bookPopulated =
    typeof src.bookId === 'object' && src.bookId !== null && src.bookId.title;

  return {
    id: String(src._id ?? src.id),
    authorId: authorPopulated ? String(src.authorId._id) : String(src.authorId),
    author: authorPopulated
      ? {
          id: String(src.authorId._id),
          username: src.authorId.username,
          profileVisibility: src.authorId.preferences?.privacy?.profileVisibility || 'private',
        }
      : null,
    type: src.type || 'text',
    audience: src.audience || 'public',
    text: src.text ?? null,
    attachments: Array.isArray(src.attachments)
      ? src.attachments.map((att) => ({
          url: att.url,
          alt: att.alt || '',
          mimeType: att.mimeType || 'image/jpeg',
          sizeBytes: Number(att.sizeBytes || 0),
        }))
      : [],
    bookId: src.bookId ? (bookPopulated ? String(src.bookId._id) : String(src.bookId)) : null,
    book: bookPopulated
      ? {
          id: String(src.bookId._id),
          title: src.bookId.title,
        }
      : null,
    reviewId: src.reviewId ? String(src.reviewId) : null,
    achievementKey: src.achievementKey ?? null,
    metadata: {
      bookTitle: src.metadata?.bookTitle ?? null,
      rating: src.metadata?.rating ?? null,
      containsSpoiler: Boolean(src.metadata?.containsSpoiler ?? false),
      badgeTitle: src.metadata?.badgeTitle ?? null,
      badgeKey: src.metadata?.badgeKey ?? null,
    },
    moderationStatus: src.moderationStatus || 'active',
    reportCount: Number(src.reportCount || 0),
    reactionsCount: Number(src.reactionsCount || 0),
    reactionBreakdown: {
      like: Number(src.reactionBreakdown?.like || 0),
      celebrate: Number(src.reactionBreakdown?.celebrate || 0),
      insightful: Number(src.reactionBreakdown?.insightful || 0),
      love: Number(src.reactionBreakdown?.love || 0),
    },
    commentsCount: Number(src.commentsCount || 0),
    myReaction: myReaction ?? null,
    savedByMe: Boolean(savedByMe),
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
    updatedAt: src.updatedAt ? new Date(src.updatedAt).toISOString() : null,
  };
}

export const Post = mongoose.models.Post || mongoose.model('Post', postSchema);
