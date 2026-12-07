import mongoose from 'mongoose';

const bookEditionSchema = new mongoose.Schema(
  {
    bookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Book',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    isbn10: {
      type: String,
      index: { sparse: true },
    },
    isbn13: {
      type: String,
    },
    normalizedIsbn: {
      type: String,
    },
    publisher: {
      type: String,
      default: null,
      trim: true,
      maxlength: 200,
    },
    publishedDate: {
      type: String,
      default: null,
      trim: true,
      maxlength: 40,
    },
    language: {
      type: String,
      default: 'English',
      trim: true,
      maxlength: 60,
    },
    pageCount: {
      type: Number,
      default: null,
      min: 1,
      max: 50000,
    },
    format: {
      type: String,
      enum: ['hardcover', 'paperback', 'ebook', 'audiobook', 'unknown'],
      default: 'paperback',
    },
    audioDurationSeconds: {
      type: Number,
      default: null,
      min: 1,
    },
    cover: {
      url: { type: String, default: null },
      source: { type: String, default: 'readora_fallback' },
      license: { type: String, default: 'original_fallback' },
      attribution: { type: String, default: 'Readora Original Cover' },
      isFallback: { type: Boolean, default: true },
    },
    source: {
      type: String,
      enum: ['manual', 'google_books', 'open_library'],
      default: 'manual',
    },
    externalId: {
      type: String,
    },
    reviewStatus: {
      type: String,
      enum: ['approved', 'pending_review', 'rejected'],
      default: 'approved',
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true },
);

bookEditionSchema.index(
  { isbn13: 1 },
  { unique: true, partialFilterExpression: { isbn13: { $type: 'string' } } },
);
bookEditionSchema.index(
  { normalizedIsbn: 1 },
  { unique: true, partialFilterExpression: { normalizedIsbn: { $type: 'string' } } },
);
bookEditionSchema.index(
  { source: 1, externalId: 1 },
  { unique: true, partialFilterExpression: { externalId: { $type: 'string' } } },
);

export function sanitizeBookEdition(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const hasUrl = Boolean(src.cover?.url);
  return {
    id: String(src._id ?? src.id),
    bookId: String(src.bookId),
    title: src.title,
    isbn10: src.isbn10 ?? null,
    isbn13: src.isbn13 ?? null,
    normalizedIsbn: src.normalizedIsbn ?? null,
    publisher: src.publisher ?? null,
    publishedDate: src.publishedDate ?? null,
    language: src.language ?? 'English',
    pageCount: src.pageCount ?? null,
    format: src.format ?? 'paperback',
    audioDurationSeconds: src.audioDurationSeconds ?? null,
    cover: {
      url: src.cover?.url ?? null,
      source: hasUrl ? src.cover?.source || src.source || 'external' : 'readora_fallback',
      license: hasUrl ? src.cover?.license || 'provider_metadata' : 'original_fallback',
      attribution: hasUrl
        ? src.cover?.attribution || 'External book metadata cover'
        : 'Readora Original Fallback Cover',
      isFallback: !hasUrl,
    },
    source: src.source ?? 'manual',
    externalId: src.externalId ?? null,
    reviewStatus: src.reviewStatus ?? 'approved',
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
    updatedAt: src.updatedAt ? new Date(src.updatedAt).toISOString() : null,
  };
}

export const BookEdition =
  mongoose.models.BookEdition || mongoose.model('BookEdition', bookEditionSchema);
