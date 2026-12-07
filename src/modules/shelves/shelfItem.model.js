import mongoose from 'mongoose';

const shelfItemSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    shelfId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Shelf',
      required: true,
      index: true,
    },
    userBookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'UserBook',
      required: true,
      index: true,
    },
    position: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true },
);

shelfItemSchema.index({ shelfId: 1, userBookId: 1 }, { unique: true });
shelfItemSchema.index({ shelfId: 1, position: 1, createdAt: 1 });

export function sanitizeShelfItem(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    shelfId: String(src.shelfId),
    userBookId: String(src.userBookId),
    position: src.position ?? 0,
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
  };
}

export const ShelfItem =
  mongoose.models.ShelfItem || mongoose.model('ShelfItem', shelfItemSchema);
