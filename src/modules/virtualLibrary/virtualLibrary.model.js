import mongoose from 'mongoose';
import {
  AMBIENT_LIGHTING_MODES,
  DECORATION_TYPE_KEYS,
  DEFAULT_AMBIENT_SETTINGS,
  ROOM_THEME_KEYS,
  WEATHER_ANIMATION_MODES,
} from '../store/catalogConstants.js';

const decorationSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, trim: true },
    type: {
      type: String,
      enum: DECORATION_TYPE_KEYS,
      required: true,
    },
    x: { type: Number, required: true },
    y: { type: Number, required: true },
    width: { type: Number, required: true },
    height: { type: Number, required: true },
    label: { type: String, default: '' },
  },
  { _id: false },
);

const ambientSettingsSchema = new mongoose.Schema(
  {
    lighting: {
      type: String,
      enum: AMBIENT_LIGHTING_MODES,
      default: DEFAULT_AMBIENT_SETTINGS.lighting,
    },
    weatherAnimation: {
      type: String,
      enum: WEATHER_ANIMATION_MODES,
      default: DEFAULT_AMBIENT_SETTINGS.weatherAnimation,
    },
    showPets: {
      type: Boolean,
      default: DEFAULT_AMBIENT_SETTINGS.showPets,
    },
    seasonalDecor: {
      type: Boolean,
      default: DEFAULT_AMBIENT_SETTINGS.seasonalDecor,
    },
    animationsEnabled: {
      type: Boolean,
      default: DEFAULT_AMBIENT_SETTINGS.animationsEnabled,
    },
  },
  { _id: false },
);

const virtualLibrarySchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
      default: 'My Cozy Bookcase',
    },
    roomTheme: {
      type: String,
      enum: ROOM_THEME_KEYS,
      default: 'cozy_corner',
    },
    ambientSettings: {
      type: ambientSettingsSchema,
      default: () => ({ ...DEFAULT_AMBIENT_SETTINGS }),
    },
    visibility: {
      type: String,
      enum: ['private', 'public'],
      default: 'private',
    },
    isDefault: {
      type: Boolean,
      default: false,
    },
    logicalWidth: {
      type: Number,
      default: 1200,
      min: 600,
      max: 2400,
    },
    logicalHeight: {
      type: Number,
      default: 820,
      min: 500,
      max: 2000,
    },
    decorations: {
      type: [decorationSchema],
      default: [],
    },
    revision: {
      type: Number,
      default: 1,
      min: 1,
    },
    likesCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true },
);

virtualLibrarySchema.index(
  { ownerId: 1 },
  { unique: true, partialFilterExpression: { isDefault: true } },
);

export function sanitizeVirtualLibrary(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    ownerId: String(src.ownerId),
    name: src.name,
    roomTheme: src.roomTheme ?? 'cozy_corner',
    ambientSettings: {
      lighting: src.ambientSettings?.lighting ?? DEFAULT_AMBIENT_SETTINGS.lighting,
      weatherAnimation:
        src.ambientSettings?.weatherAnimation ?? DEFAULT_AMBIENT_SETTINGS.weatherAnimation,
      showPets: src.ambientSettings?.showPets ?? DEFAULT_AMBIENT_SETTINGS.showPets,
      seasonalDecor:
        src.ambientSettings?.seasonalDecor ?? DEFAULT_AMBIENT_SETTINGS.seasonalDecor,
      animationsEnabled:
        src.ambientSettings?.animationsEnabled ?? DEFAULT_AMBIENT_SETTINGS.animationsEnabled,
    },
    visibility: src.visibility ?? 'private',
    isDefault: Boolean(src.isDefault),
    logicalWidth: src.logicalWidth ?? 1200,
    logicalHeight: src.logicalHeight ?? 820,
    decorations: Array.isArray(src.decorations) ? src.decorations : [],
    revision: src.revision ?? 1,
    likesCount: Number(src.likesCount || 0),
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
    updatedAt: src.updatedAt ? new Date(src.updatedAt).toISOString() : null,
  };
}

export const VirtualLibrary =
  mongoose.models.VirtualLibrary || mongoose.model('VirtualLibrary', virtualLibrarySchema);
