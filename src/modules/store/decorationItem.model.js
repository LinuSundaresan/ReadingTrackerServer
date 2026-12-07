import mongoose from 'mongoose';

const decorationItemSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    category: {
      type: String,
      enum: ['plant', 'lamp', 'clock', 'pet', 'bookcase', 'trophy', 'seasonal'],
      required: true,
    },
    description: {
      type: String,
      required: true,
      trim: true,
    },
    priceCoins: {
      type: Number,
      required: true,
      min: 0,
    },
    isStarter: {
      type: Boolean,
      default: false,
    },
    repeatable: {
      type: Boolean,
      default: false,
    },
    maxOwned: {
      type: Number,
      default: 1,
      min: 1,
      max: 20,
    },
    defaultWidth: {
      type: Number,
      required: true,
      min: 16,
      max: 240,
    },
    defaultHeight: {
      type: Number,
      required: true,
      min: 16,
      max: 240,
    },
    assetPath: {
      type: String,
      required: true,
      trim: true,
    },
    sortOrder: {
      type: Number,
      default: 1,
    },
    active: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true },
);

export function sanitizeDecorationItem(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id ?? src.key),
    key: src.key,
    name: src.name,
    category: src.category,
    description: src.description,
    priceCoins: Number(src.priceCoins || 0),
    isStarter: Boolean(src.isStarter),
    repeatable: Boolean(src.repeatable),
    maxOwned: Number(src.maxOwned || 1),
    defaultWidth: Number(src.defaultWidth || 64),
    defaultHeight: Number(src.defaultHeight || 64),
    assetPath: src.assetPath,
    sortOrder: Number(src.sortOrder || 1),
    active: Boolean(src.active),
  };
}

export const DecorationItem =
  mongoose.models.DecorationItem || mongoose.model('DecorationItem', decorationItemSchema);
