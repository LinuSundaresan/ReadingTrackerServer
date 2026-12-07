import mongoose from 'mongoose';

const libraryThemeSchema = new mongoose.Schema(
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
    isPremiumOnly: {
      type: Boolean,
      default: false,
    },
    palette: {
      wallBg: { type: String, required: true },
      wallAccent: { type: String, required: true },
      timber: { type: String, required: true },
      timberDark: { type: String, required: true },
      trim: { type: String, required: true },
      floor: { type: String, required: true },
      textInk: { type: String, required: true },
      lampGlow: { type: String, required: true },
    },
    artworkPath: {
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

export function sanitizeLibraryTheme(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id ?? src.key),
    key: src.key,
    name: src.name,
    description: src.description,
    priceCoins: Number(src.priceCoins || 0),
    isStarter: Boolean(src.isStarter),
    isPremiumOnly: Boolean(src.isPremiumOnly),
    palette: src.palette,
    artworkPath: src.artworkPath,
    sortOrder: Number(src.sortOrder || 1),
    active: Boolean(src.active),
  };
}

export const LibraryTheme =
  mongoose.models.LibraryTheme || mongoose.model('LibraryTheme', libraryThemeSchema);
