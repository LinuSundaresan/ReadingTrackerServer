import mongoose from 'mongoose';

export const NOTIFICATION_CATEGORIES = ['goal', 'loan', 'event', 'club', 'system'];
export const CHANNEL_DELIVERY_STATUSES = [
  'pending',
  'delivered',
  'disabled',
  'unverified',
  'failed',
  'skipped',
];

const channelStateSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: CHANNEL_DELIVERY_STATUSES,
      default: 'pending',
    },
    deliveredAt: { type: Date, default: null },
    error: { type: String, default: null },
  },
  { _id: false },
);

const notificationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    category: {
      type: String,
      enum: NOTIFICATION_CATEGORIES,
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    body: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    actionUrl: {
      type: String,
      default: null,
      trim: true,
      maxlength: 300,
    },
    sourceType: {
      type: String,
      default: null,
      trim: true,
    },
    sourceId: {
      type: String,
      default: null,
      trim: true,
    },
    dedupKey: {
      type: String,
      required: true,
      unique: true,
    },
    isRead: {
      type: Boolean,
      default: false,
      index: true,
    },
    readAt: {
      type: Date,
      default: null,
    },
    deliveryChannels: {
      inApp: { type: channelStateSchema, default: () => ({ status: 'delivered', deliveredAt: new Date() }) },
      push: { type: channelStateSchema, default: () => ({ status: 'disabled' }) },
      email: { type: channelStateSchema, default: () => ({ status: 'disabled' }) },
    },
    externalDeliveryUnverified: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true },
);

notificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, sourceType: 1, sourceId: 1 });

export const Notification =
  mongoose.models.Notification || mongoose.model('Notification', notificationSchema);

export function sanitizeNotification(doc) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(obj._id ?? obj.id),
    userId: String(obj.userId),
    category: obj.category,
    title: obj.title,
    body: obj.body,
    actionUrl: obj.actionUrl ?? null,
    sourceType: obj.sourceType ?? null,
    sourceId: obj.sourceId ?? null,
    dedupKey: obj.dedupKey,
    isRead: Boolean(obj.isRead),
    readAt: obj.readAt ? new Date(obj.readAt).toISOString() : null,
    deliveryChannels: {
      inApp: {
        status: obj.deliveryChannels?.inApp?.status || 'delivered',
        deliveredAt: obj.deliveryChannels?.inApp?.deliveredAt
          ? new Date(obj.deliveryChannels.inApp.deliveredAt).toISOString()
          : null,
        error: obj.deliveryChannels?.inApp?.error ?? null,
      },
      push: {
        status: obj.deliveryChannels?.push?.status || 'disabled',
        deliveredAt: obj.deliveryChannels?.push?.deliveredAt
          ? new Date(obj.deliveryChannels.push.deliveredAt).toISOString()
          : null,
        error: obj.deliveryChannels?.push?.error ?? null,
      },
      email: {
        status: obj.deliveryChannels?.email?.status || 'disabled',
        deliveredAt: obj.deliveryChannels?.email?.deliveredAt
          ? new Date(obj.deliveryChannels.email.deliveredAt).toISOString()
          : null,
        error: obj.deliveryChannels?.email?.error ?? null,
      },
    },
    externalDeliveryUnverified: Boolean(obj.externalDeliveryUnverified),
    createdAt: obj.createdAt ? new Date(obj.createdAt).toISOString() : null,
  };
}
