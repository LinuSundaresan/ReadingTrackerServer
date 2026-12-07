import mongoose from 'mongoose';

export const BOOK_MOODS = [
  'cozy',
  'reflective',
  'adventurous',
  'suspenseful',
  'inspiring',
  'scholarly',
];

const bookSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    subtitle: {
      type: String,
      default: null,
      trim: true,
      maxlength: 300,
    },
    titleNormalized: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      index: true,
    },
    authors: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Author',
      },
    ],
    description: {
      type: String,
      default: null,
      maxlength: 10000,
    },
    languages: {
      type: [String],
      default: [],
      index: true,
    },
    genres: {
      type: [String],
      default: [],
      index: true,
    },
    moods: {
      type: [String],
      enum: BOOK_MOODS,
      default: [],
      index: true,
    },
    publishedYear: {
      type: Number,
      default: null,
    },
    source: {
      type: String,
      enum: ['manual', 'google_books', 'open_library'],
      default: 'manual',
    },
    externalIds: {
      googleBooksVolumeId: { type: String },
      openLibraryWorkKey: { type: String },
    },
    attribution: {
      provider: { type: String, default: 'Readora Local Catalogue' },
      externalUrl: { type: String, default: null },
      fetchedAt: { type: Date, default: null },
    },
    isRegionalSubmission: {
      type: Boolean,
      default: false,
    },
    reviewStatus: {
      type: String,
      enum: ['approved', 'pending_review', 'rejected'],
      default: 'approved',
      index: true,
    },
    reviewNote: {
      type: String,
      default: null,
      maxlength: 500,
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    mergedIntoBookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Book',
      default: null,
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    ratingStats: {
      averageRating: { type: Number, default: 0, min: 0, max: 5 },
      ratingsCount: { type: Number, default: 0, min: 0 },
      distribution: {
        1: { type: Number, default: 0, min: 0 },
        2: { type: Number, default: 0, min: 0 },
        3: { type: Number, default: 0, min: 0 },
        4: { type: Number, default: 0, min: 0 },
        5: { type: Number, default: 0, min: 0 },
      },
    },
  },
  { timestamps: true },
);

bookSchema.index(
  { 'externalIds.googleBooksVolumeId': 1 },
  {
    unique: true,
    partialFilterExpression: { 'externalIds.googleBooksVolumeId': { $type: 'string' } },
  },
);
bookSchema.index(
  { 'externalIds.openLibraryWorkKey': 1 },
  {
    unique: true,
    partialFilterExpression: { 'externalIds.openLibraryWorkKey': { $type: 'string' } },
  },
);

export function sanitizeBook(doc, { sanitizeAuthorFn } = {}) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const authors = Array.isArray(src.authors)
    ? src.authors.map((a) =>
        typeof a === 'object' && a !== null && a.name
          ? sanitizeAuthorFn
            ? sanitizeAuthorFn(a)
            : { id: String(a._id ?? a.id), name: a.name }
          : { id: String(a) },
      )
    : [];

  return {
    id: String(src._id ?? src.id),
    title: src.title,
    subtitle: src.subtitle ?? null,
    authors,
    description: src.description ?? null,
    mergedIntoBookId: src.mergedIntoBookId ? String(src.mergedIntoBookId) : null,
    languages: Array.isArray(src.languages) ? [...src.languages] : [],
    genres: Array.isArray(src.genres) ? [...src.genres] : [],
    moods: Array.isArray(src.moods) ? [...src.moods] : [],
    publishedYear: src.publishedYear ?? null,
    source: src.source ?? 'manual',
    externalIds: {
      googleBooksVolumeId: src.externalIds?.googleBooksVolumeId ?? null,
      openLibraryWorkKey: src.externalIds?.openLibraryWorkKey ?? null,
    },
    attribution: {
      provider: src.attribution?.provider ?? 'Readora Local Catalogue',
      externalUrl: src.attribution?.externalUrl ?? null,
      fetchedAt: src.attribution?.fetchedAt
        ? new Date(src.attribution.fetchedAt).toISOString()
        : null,
    },
    isRegionalSubmission: Boolean(src.isRegionalSubmission),
    reviewStatus: src.reviewStatus ?? 'approved',
    reviewNote: src.reviewNote ?? null,
    createdBy: src.createdBy ? String(src.createdBy) : null,
    ratingStats: {
      averageRating: Number(src.ratingStats?.averageRating ?? 0),
      ratingsCount: Number(src.ratingStats?.ratingsCount ?? 0),
      distribution: {
        1: Number(src.ratingStats?.distribution?.[1] ?? 0),
        2: Number(src.ratingStats?.distribution?.[2] ?? 0),
        3: Number(src.ratingStats?.distribution?.[3] ?? 0),
        4: Number(src.ratingStats?.distribution?.[4] ?? 0),
        5: Number(src.ratingStats?.distribution?.[5] ?? 0),
      },
    },
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
    updatedAt: src.updatedAt ? new Date(src.updatedAt).toISOString() : null,
  };
}

export const Book = mongoose.models.Book || mongoose.model('Book', bookSchema);
