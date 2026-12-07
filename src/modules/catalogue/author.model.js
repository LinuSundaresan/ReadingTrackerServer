import mongoose from 'mongoose';

const authorSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    nameNormalized: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      index: true,
    },
    bio: {
      type: String,
      default: null,
      maxlength: 4000,
    },
    country: {
      type: String,
      default: null,
      trim: true,
      maxlength: 80,
    },
    nationalityVerified: {
      type: Boolean,
      default: false,
    },
    source: {
      type: String,
      enum: ['manual', 'google_books', 'open_library'],
      default: 'manual',
    },
    externalIds: {
      openLibraryKey: { type: String },
      googleBooksId: { type: String },
    },
    reviewStatus: {
      type: String,
      enum: ['approved', 'pending_review', 'rejected'],
      default: 'approved',
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true },
);

authorSchema.index(
  { 'externalIds.openLibraryKey': 1 },
  {
    unique: true,
    partialFilterExpression: { 'externalIds.openLibraryKey': { $type: 'string' } },
  },
);

export function sanitizeAuthor(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    name: src.name,
    bio: src.bio ?? null,
    country: src.country ?? null,
    nationalityVerified: Boolean(src.country && src.nationalityVerified),
    source: src.source ?? 'manual',
    externalIds: {
      openLibraryKey: src.externalIds?.openLibraryKey ?? null,
      googleBooksId: src.externalIds?.googleBooksId ?? null,
    },
    reviewStatus: src.reviewStatus ?? 'approved',
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
    updatedAt: src.updatedAt ? new Date(src.updatedAt).toISOString() : null,
  };
}

export const Author =
  mongoose.models.Author || mongoose.model('Author', authorSchema);
