import mongoose from 'mongoose';
import { JOURNAL_VISIBILITIES } from './note.model.js';

export const QUOTE_CARD_THEMES = ['cozy_plaster', 'forest_ink', 'warm_oak', 'midnight_calm'];

const quoteSchema = new mongoose.Schema(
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
    excerpt: {
      type: String,
      required: true,
      trim: true,
      maxlength: 600,
    },
    personalNote: {
      type: String,
      default: null,
      trim: true,
      maxlength: 2000,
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
    cardTheme: {
      type: String,
      enum: QUOTE_CARD_THEMES,
      default: 'cozy_plaster',
    },
    visibility: {
      type: String,
      enum: JOURNAL_VISIBILITIES,
      default: 'private',
    },
  },
  { timestamps: true },
);

quoteSchema.index({ userId: 1, createdAt: -1 });
quoteSchema.index({ userId: 1, userBookId: 1, createdAt: -1 });

export const Quote = mongoose.model('Quote', quoteSchema);

export function sanitizeQuote(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    userId: String(src.userId),
    userBookId: String(src.userBookId),
    bookId: String(src.bookId),
    readingCycleId: src.readingCycleId ? String(src.readingCycleId) : null,
    readingSessionId: src.readingSessionId ? String(src.readingSessionId) : null,
    excerpt: src.excerpt,
    personalNote: src.personalNote ?? null,
    chapter: src.chapter ?? null,
    page: src.page ?? null,
    tags: Array.isArray(src.tags) ? src.tags : [],
    cardTheme: src.cardTheme || 'cozy_plaster',
    visibility: src.visibility || 'private',
    createdAt: src.createdAt instanceof Date ? src.createdAt.toISOString() : src.createdAt,
    updatedAt: src.updatedAt instanceof Date ? src.updatedAt.toISOString() : src.updatedAt,
  };
}
