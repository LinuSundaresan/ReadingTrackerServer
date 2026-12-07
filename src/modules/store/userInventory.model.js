import mongoose from 'mongoose';

const userInventorySchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    itemType: {
      type: String,
      enum: ['theme', 'decoration'],
      required: true,
    },
    itemKey: {
      type: String,
      required: true,
      trim: true,
    },
    quantity: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
    },
    acquiredVia: {
      type: String,
      enum: ['starter', 'purchase', 'reward'],
      default: 'purchase',
    },
    lastTransactionKey: {
      type: String,
      default: null,
      trim: true,
    },
    acquiredAt: {
      type: Date,
      default: () => new Date(),
    },
  },
  { timestamps: true },
);

userInventorySchema.index({ userId: 1, itemType: 1, itemKey: 1 }, { unique: true });

export function sanitizeInventoryItem(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    userId: String(src.userId),
    itemType: src.itemType,
    itemKey: src.itemKey,
    quantity: Number(src.quantity || 1),
    acquiredVia: src.acquiredVia,
    acquiredAt: src.acquiredAt ? new Date(src.acquiredAt).toISOString() : null,
  };
}

export const UserInventory =
  mongoose.models.UserInventory || mongoose.model('UserInventory', userInventorySchema);
