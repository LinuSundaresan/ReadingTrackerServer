import mongoose from 'mongoose';

export const NOTE_TYPES = ['note', 'reflection', 'summary'];
export const JOURNAL_VISIBILITIES = ['private', 'public'];

const noteSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    userBookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'UserBook',
      required: true,
      index: true,
    },
    bookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Book',
      required: true,
      index: true,
    },
    readingCycleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ReadingCycle',
      default: null,
    },
    readingSessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ReadingSession',
      default: null,
    },
    noteType: {
      type: String,
      enum: NOTE_TYPES,
      default: 'note',
    },
    title: {
      type: String,
      default: null,
      trim: true,
      maxlength: 160,
    },
    content: {
      type: String,
      required: true,
      trim: true,
      maxlength: 8000,
    },
    chapter: {
      type: String,
      default: null,
      trim: true,
      maxlength: 120,
    },
    page: {
      type: Number,
      default: null,
      min: 0,
      max: 100000,
    },
    tags: {
      type: [String],
      default: [],
    },
    visibility: {
      type: String,
      enum: JOURNAL_VISIBILITIES,
      default: 'private',
    },
  },
  { timestamps: true },
);

noteSchema.index({ userId: 1, createdAt: -1 });
noteSchema.index({ userId: 1, userBookId: 1, createdAt: -1 });
noteSchema.index({ userId: 1, noteType: 1 });

export const Note = mongoose.model('Note', noteSchema);

export function sanitizeNote(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    userId: String(src.userId),
    userBookId: String(src.userBookId),
    bookId: String(src.bookId),
    readingCycleId: src.readingCycleId ? String(src.readingCycleId) : null,
    readingSessionId: src.readingSessionId ? String(src.readingSessionId) : null,
    noteType: src.noteType || 'note',
    title: src.title ?? null,
    content: src.content,
    chapter: src.chapter ?? null,
    page: src.page ?? null,
    tags: Array.isArray(src.tags) ? src.tags : [],
    visibility: src.visibility || 'private',
    createdAt: src.createdAt instanceof Date ? src.createdAt.toISOString() : src.createdAt,
    updatedAt: src.updatedAt instanceof Date ? src.updatedAt.toISOString() : src.updatedAt,
  };
}
