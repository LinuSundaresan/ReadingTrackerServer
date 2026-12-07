import mongoose from 'mongoose';

export const DISPLAY_MODES = ['cover', 'spine', 'stack'];

const shelfPlacementSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    virtualLibraryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'VirtualLibrary',
      required: true,
    },
    virtualShelfId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'VirtualShelf',
      required: true,
      index: true,
    },
    userBookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'UserBook',
      required: true,
    },
    slotIndex: {
      type: Number,
      required: true,
      min: 0,
    },
    displayMode: {
      type: String,
      enum: DISPLAY_MODES,
      default: 'spine',
    },
    tiltDegrees: {
      type: Number,
      default: 0,
      min: -15,
      max: 15,
    },
    stackGroupId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 64,
    },
    zIndex: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true },
);

shelfPlacementSchema.index({ virtualLibraryId: 1, userBookId: 1 }, { unique: true });

export function sanitizeShelfPlacement(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    ownerId: String(src.ownerId),
    virtualLibraryId: String(src.virtualLibraryId),
    virtualShelfId: String(src.virtualShelfId),
    userBookId: String(src.userBookId),
    slotIndex: src.slotIndex ?? 0,
    displayMode: src.displayMode ?? 'spine',
    tiltDegrees: src.tiltDegrees ?? 0,
    stackGroupId: src.stackGroupId ?? null,
    zIndex: src.zIndex ?? 0,
  };
}

export const ShelfPlacement =
  mongoose.models.ShelfPlacement || mongoose.model('ShelfPlacement', shelfPlacementSchema);
