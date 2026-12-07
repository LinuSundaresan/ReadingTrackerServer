import mongoose from 'mongoose';

const reviewSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    bookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Book',
      required: true,
      index: true,
    },
    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
      validate: {
        validator: Number.isInteger,
        message: 'Rating must be an integer between 1 and 5.',
      },
    },
    text: {
      type: String,
      default: null,
      trim: true,
      maxlength: 5000,
    },
    containsSpoiler: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      enum: ['active', 'hidden', 'deleted'],
      default: 'active',
      index: true,
    },
    isCurrent: {
      type: Boolean,
      default: true,
    },
    likesCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    reportCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    editedAt: {
      type: Date,
      default: null,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true },
);

reviewSchema.index(
  { userId: 1, bookId: 1 },
  { unique: true, partialFilterExpression: { isCurrent: true } },
);
reviewSchema.index({ bookId: 1, status: 1, createdAt: -1, _id: -1 });
reviewSchema.index({ bookId: 1, status: 1, rating: -1, createdAt: -1, _id: -1 });
reviewSchema.index({ bookId: 1, status: 1, likesCount: -1, createdAt: -1, _id: -1 });
reviewSchema.index({ userId: 1, status: 1, createdAt: -1, _id: -1 });

export function sanitizeReview(doc, { likedByMe = false, authorUser = null, bookInfo = null } = {}) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const rawUser =
    authorUser ||
    (typeof src.userId === 'object' && src.userId !== null && src.userId.username
      ? src.userId
      : null);
  const rawBook =
    bookInfo ||
    (typeof src.bookId === 'object' && src.bookId !== null && src.bookId.title ? src.bookId : null);

  return {
    id: String(src._id ?? src.id),
    userId:
      typeof src.userId === 'object' && src.userId !== null && src.userId._id
        ? String(src.userId._id)
        : String(src.userId),
    bookId:
      typeof src.bookId === 'object' && src.bookId !== null && src.bookId._id
        ? String(src.bookId._id)
        : String(src.bookId),
    author: rawUser
      ? {
          id: String(rawUser._id ?? rawUser.id),
          username: rawUser.username,
          profileVisibility: rawUser.preferences?.privacy?.profileVisibility || 'private',
        }
      : null,
    book: rawBook
      ? {
          id: String(rawBook._id ?? rawBook.id),
          title: rawBook.title,
        }
      : null,
    rating: Number(src.rating),
    text: src.text ?? null,
    containsSpoiler: Boolean(src.containsSpoiler),
    status: src.status || 'active',
    likesCount: Number(src.likesCount || 0),
    likedByMe: Boolean(likedByMe),
    reportCount: Number(src.reportCount || 0),
    editedAt: src.editedAt ? new Date(src.editedAt).toISOString() : null,
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
    updatedAt: src.updatedAt ? new Date(src.updatedAt).toISOString() : null,
  };
}

export const Review = mongoose.models.Review || mongoose.model('Review', reviewSchema);
