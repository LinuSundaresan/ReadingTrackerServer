import mongoose from 'mongoose';

const shelfSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    nameNormalized: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    description: {
      type: String,
      default: null,
      trim: true,
      maxlength: 300,
    },
    visibility: {
      type: String,
      enum: ['private', 'public'],
      default: 'private',
      index: true,
    },
    sortOrder: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true },
);

shelfSchema.index({ userId: 1, nameNormalized: 1 }, { unique: true });

export function sanitizeShelf(doc, { itemCount } = {}) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    userId: String(src.userId),
    name: src.name,
    description: src.description ?? null,
    visibility: src.visibility ?? 'private',
    sortOrder: src.sortOrder ?? 0,
    ...(itemCount !== undefined ? { itemCount } : {}),
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
    updatedAt: src.updatedAt ? new Date(src.updatedAt).toISOString() : null,
  };
}

export const Shelf = mongoose.models.Shelf || mongoose.model('Shelf', shelfSchema);
