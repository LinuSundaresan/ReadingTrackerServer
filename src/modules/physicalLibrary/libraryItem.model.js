import mongoose from 'mongoose';

export const OWNERSHIP_TYPES = ['owned', 'borrowed', 'wishlist'];
export const ITEM_CONDITIONS = ['new', 'like_new', 'good', 'fair', 'poor'];

const libraryItemSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    editionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BookEdition',
      required: true,
      index: true,
    },
    bookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Book',
      required: true,
      index: true,
    },
    ownershipType: {
      type: String,
      enum: OWNERSHIP_TYPES,
      default: 'owned',
      index: true,
    },
    copyLabel: {
      type: String,
      default: null,
      trim: true,
      maxlength: 80,
    },
    condition: {
      type: String,
      enum: ITEM_CONDITIONS,
      default: 'good',
    },
    purchaseDate: {
      type: Date,
      default: null,
    },
    purchasePrice: {
      type: Number,
      default: null,
      min: 0,
    },
    currency: {
      type: String,
      default: null,
      trim: true,
      uppercase: true,
      maxlength: 3,
    },
    seller: {
      type: String,
      default: null,
      trim: true,
      maxlength: 120,
    },
    physicalLocation: {
      type: String,
      default: null,
      trim: true,
      maxlength: 120,
    },
    barcode: {
      type: String,
      default: null,
      trim: true,
      maxlength: 64,
      index: true,
    },
    notes: {
      type: String,
      default: null,
      trim: true,
      maxlength: 1000,
    },
  },
  { timestamps: true },
);

export function sanitizeLibraryItem(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    ownerId: String(src.ownerId),
    editionId: String(src.editionId),
    bookId: String(src.bookId),
    ownershipType: src.ownershipType ?? 'owned',
    copyLabel: src.copyLabel ?? null,
    condition: src.condition ?? 'good',
    purchaseDate: src.purchaseDate ? new Date(src.purchaseDate).toISOString() : null,
    purchasePrice: src.purchasePrice ?? null,
    currency: src.currency ?? null,
    seller: src.seller ?? null,
    physicalLocation: src.physicalLocation ?? null,
    barcode: src.barcode ?? null,
    notes: src.notes ?? null,
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
    updatedAt: src.updatedAt ? new Date(src.updatedAt).toISOString() : null,
  };
}

export const LibraryItem =
  mongoose.models.LibraryItem || mongoose.model('LibraryItem', libraryItemSchema);
