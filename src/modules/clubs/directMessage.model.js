import mongoose from 'mongoose';

export const DM_REPORT_REASONS = ['spam', 'harassment', 'inappropriate', 'other'];
export const DM_AUTO_HIDE_REPORT_THRESHOLD = 3;

const directMessageSchema = new mongoose.Schema(
  {
    conversationKey: {
      type: String,
      required: true,
      index: true,
    },
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    recipientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    body: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 2000,
    },
    moderationStatus: {
      type: String,
      enum: ['active', 'hidden'],
      default: 'active',
      index: true,
    },
    reportsCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true },
);

directMessageSchema.index({ conversationKey: 1, createdAt: 1 });

const directMessageReportSchema = new mongoose.Schema(
  {
    messageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DirectMessage',
      required: true,
      index: true,
    },
    reporterId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    reason: {
      type: String,
      enum: DM_REPORT_REASONS,
      required: true,
    },
    details: {
      type: String,
      default: null,
      trim: true,
      maxlength: 1000,
    },
  },
  { timestamps: true },
);

directMessageReportSchema.index({ messageId: 1, reporterId: 1 }, { unique: true });

export const DirectMessage =
  mongoose.models.DirectMessage || mongoose.model('DirectMessage', directMessageSchema);

export const DirectMessageReport =
  mongoose.models.DirectMessageReport ||
  mongoose.model('DirectMessageReport', directMessageReportSchema);

export function makeConversationKey(userA, userB) {
  return [String(userA), String(userB)].sort().join(':');
}

export function sanitizeDirectMessage(doc) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(obj._id ?? obj.id),
    conversationKey: obj.conversationKey,
    senderId: String(obj.senderId?._id ?? obj.senderId),
    senderUsername:
      obj.senderId && typeof obj.senderId === 'object' && obj.senderId.username
        ? obj.senderId.username
        : null,
    recipientId: String(obj.recipientId?._id ?? obj.recipientId),
    recipientUsername:
      obj.recipientId && typeof obj.recipientId === 'object' && obj.recipientId.username
        ? obj.recipientId.username
        : null,
    body: obj.body,
    moderationStatus: obj.moderationStatus,
    createdAt: obj.createdAt ? new Date(obj.createdAt).toISOString() : null,
  };
}
