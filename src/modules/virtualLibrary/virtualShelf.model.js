import mongoose from 'mongoose';

const virtualShelfSchema = new mongoose.Schema(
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
      index: true,
    },
    bookcaseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Bookcase',
      required: true,
      index: true,
    },
    label: {
      type: String,
      default: 'Shelf',
      trim: true,
      maxlength: 80,
    },
    x: { type: Number, required: true },
    y: { type: Number, required: true },
    width: { type: Number, required: true, min: 80 },
    baselineY: { type: Number, required: true },
    maxCapacity: { type: Number, default: 10, min: 1, max: 30 },
    orderIndex: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

export function sanitizeVirtualShelf(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    ownerId: String(src.ownerId),
    virtualLibraryId: String(src.virtualLibraryId),
    bookcaseId: String(src.bookcaseId),
    label: src.label,
    x: src.x,
    y: src.y,
    width: src.width,
    baselineY: src.baselineY,
    maxCapacity: src.maxCapacity ?? 10,
    orderIndex: src.orderIndex ?? 0,
  };
}

export const VirtualShelf =
  mongoose.models.VirtualShelf || mongoose.model('VirtualShelf', virtualShelfSchema);
