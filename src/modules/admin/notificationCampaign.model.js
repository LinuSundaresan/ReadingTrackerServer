import mongoose from 'mongoose';

export const CAMPAIGN_STATUSES = ['draft', 'previewed', 'approved', 'dispatched'];

const notificationCampaignSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 140,
    },
    body: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 1000,
    },
    category: {
      type: String,
      enum: ['system', 'event', 'club'],
      default: 'system',
    },
    actionUrl: {
      type: String,
      default: null,
      trim: true,
      maxlength: 300,
    },
    targetAudience: {
      scope: {
        type: String,
        enum: ['all_active', 'language'],
        default: 'all_active',
      },
      language: {
        type: String,
        default: null,
        trim: true,
        maxlength: 60,
      },
    },
    status: {
      type: String,
      enum: CAMPAIGN_STATUSES,
      default: 'draft',
      index: true,
    },
    estimatedRecipientsCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    previewedAt: {
      type: Date,
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    approvedAt: {
      type: Date,
      default: null,
    },
    dispatchedAt: {
      type: Date,
      default: null,
    },
    dispatchedCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true },
);

export const NotificationCampaign =
  mongoose.models.NotificationCampaign ||
  mongoose.model('NotificationCampaign', notificationCampaignSchema);

export function sanitizeCampaign(doc) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(obj._id ?? obj.id),
    title: obj.title,
    body: obj.body,
    category: obj.category,
    actionUrl: obj.actionUrl ?? null,
    targetAudience: {
      scope: obj.targetAudience?.scope || 'all_active',
      language: obj.targetAudience?.language ?? null,
    },
    status: obj.status,
    estimatedRecipientsCount: Number(obj.estimatedRecipientsCount ?? 0),
    previewedAt: obj.previewedAt ? new Date(obj.previewedAt).toISOString() : null,
    createdBy: String(obj.createdBy),
    approvedBy: obj.approvedBy ? String(obj.approvedBy) : null,
    approvedAt: obj.approvedAt ? new Date(obj.approvedAt).toISOString() : null,
    dispatchedAt: obj.dispatchedAt ? new Date(obj.dispatchedAt).toISOString() : null,
    dispatchedCount: Number(obj.dispatchedCount ?? 0),
    createdAt: obj.createdAt ? new Date(obj.createdAt).toISOString() : null,
  };
}
