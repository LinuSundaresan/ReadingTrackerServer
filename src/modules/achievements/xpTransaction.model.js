import mongoose from 'mongoose';

export const XP_ENTRY_TYPES = [
  'session',
  'cycle_finish',
  'task',
  'milestone',
  'event',
  'compensation',
];

const xpTransactionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    entryType: {
      type: String,
      enum: XP_ENTRY_TYPES,
      required: true,
      index: true,
    },
    amount: {
      type: Number,
      required: true,
      validate: {
        validator: (val) => Number.isInteger(val) && val !== 0,
        message: 'XP transaction amount must be a non-zero integer.',
      },
    },
    rewardEventKey: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    sourceGroupKey: {
      type: String,
      required: true,
      index: true,
      trim: true,
    },
    sourceType: {
      type: String,
      enum: ['ReadingSession', 'ReadingCycle', 'UserTask', 'Achievement', 'ReadingEvent', 'SystemCorrection'],
      required: true,
    },
    sourceId: {
      type: String,
      default: null,
    },
    localDate: {
      type: String,
      default: null,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    summary: {
      type: String,
      required: true,
      maxlength: 240,
    },
    reason: {
      type: String,
      default: null,
      maxlength: 400,
    },
    compensatesEventKey: {
      type: String,
      default: null,
    },
  },
  { timestamps: true },
);

xpTransactionSchema.index({ userId: 1, createdAt: -1 });
xpTransactionSchema.index({ userId: 1, sourceGroupKey: 1 });

export const XpTransaction =
  mongoose.models.XpTransaction || mongoose.model('XpTransaction', xpTransactionSchema);

export function sanitizeXpTransaction(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    userId: String(src.userId),
    entryType: src.entryType,
    amount: src.amount,
    rewardEventKey: src.rewardEventKey,
    sourceGroupKey: src.sourceGroupKey,
    sourceType: src.sourceType,
    sourceId: src.sourceId ?? null,
    localDate: src.localDate ?? null,
    summary: src.summary,
    reason: src.reason ?? null,
    compensatesEventKey: src.compensatesEventKey ?? null,
    createdAt:
      src.createdAt instanceof Date ? src.createdAt.toISOString() : src.createdAt ?? null,
  };
}
