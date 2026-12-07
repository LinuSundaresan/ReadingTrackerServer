import mongoose from 'mongoose';

export const READING_STATUSES = [
  'want_to_read',
  'reading',
  'completed',
  'paused',
  'dnf',
];

const userBookSchema = new mongoose.Schema(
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
    selectedEditionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BookEdition',
      default: null,
    },
    status: {
      type: String,
      enum: READING_STATUSES,
      default: 'want_to_read',
      index: true,
    },
    favourite: {
      type: Boolean,
      default: false,
    },
    tags: {
      type: [String],
      default: [],
    },
    isArchived: {
      type: Boolean,
      default: false,
      index: true,
    },
    archivedAt: {
      type: Date,
      default: null,
    },
    completedCyclesCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true },
);

userBookSchema.index({ userId: 1, bookId: 1 }, { unique: true });
userBookSchema.index({ userId: 1, isArchived: 1, updatedAt: -1 });
userBookSchema.index({ userId: 1, isArchived: 1, status: 1, updatedAt: -1 });

export function sanitizeUserBook(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    userId: String(src.userId),
    bookId:
      typeof src.bookId === 'object' && src.bookId !== null && src.bookId._id
        ? String(src.bookId._id)
        : String(src.bookId),
    selectedEditionId:
      typeof src.selectedEditionId === 'object' &&
      src.selectedEditionId !== null &&
      src.selectedEditionId._id
        ? String(src.selectedEditionId._id)
        : src.selectedEditionId
          ? String(src.selectedEditionId)
          : null,
    status: src.status,
    favourite: Boolean(src.favourite),
    tags: Array.isArray(src.tags) ? [...src.tags] : [],
    isArchived: Boolean(src.isArchived),
    archivedAt: src.archivedAt ? new Date(src.archivedAt).toISOString() : null,
    completedCyclesCount: src.completedCyclesCount ?? 0,
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
    updatedAt: src.updatedAt ? new Date(src.updatedAt).toISOString() : null,
  };
}

export const UserBook =
  mongoose.models.UserBook || mongoose.model('UserBook', userBookSchema);
