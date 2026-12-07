import mongoose from 'mongoose';

export const DEVICE_PLATFORMS = ['web', 'android', 'ios'];
export const DEVICE_PROVIDERS = ['fcm', 'webpush'];

const notificationDeviceSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    token: {
      type: String,
      required: true,
      trim: true,
      minlength: 8,
      maxlength: 1000,
    },
    platform: {
      type: String,
      enum: DEVICE_PLATFORMS,
      default: 'web',
    },
    provider: {
      type: String,
      enum: DEVICE_PROVIDERS,
      default: 'webpush',
    },
    label: {
      type: String,
      default: null,
      trim: true,
      maxlength: 120,
    },
    lastSeenAt: {
      type: Date,
      default: () => new Date(),
    },
  },
  { timestamps: true },
);

notificationDeviceSchema.index({ userId: 1, token: 1 }, { unique: true });

export const NotificationDevice =
  mongoose.models.NotificationDevice ||
  mongoose.model('NotificationDevice', notificationDeviceSchema);

export function sanitizeDevice(doc) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const rawToken = String(obj.token || '');
  const maskedToken =
    rawToken.length > 14 ? `${rawToken.slice(0, 6)}...${rawToken.slice(-6)}` : rawToken;

  return {
    id: String(obj._id ?? obj.id),
    userId: String(obj.userId),
    tokenPreview: maskedToken,
    platform: obj.platform,
    provider: obj.provider,
    label: obj.label ?? null,
    lastSeenAt: obj.lastSeenAt ? new Date(obj.lastSeenAt).toISOString() : null,
    createdAt: obj.createdAt ? new Date(obj.createdAt).toISOString() : null,
  };
}
