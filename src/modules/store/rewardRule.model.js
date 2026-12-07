import mongoose from 'mongoose';

const rewardRuleSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    sourceType: {
      type: String,
      enum: ['task', 'achievement'],
      required: true,
    },
    matchPeriod: {
      type: String,
      enum: ['daily', 'weekly', 'monthly', null],
      default: null,
    },
    coins: {
      type: Number,
      required: true,
      min: 1,
    },
    description: {
      type: String,
      required: true,
      trim: true,
    },
    active: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true },
);

export function sanitizeRewardRule(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id ?? src.key),
    key: src.key,
    title: src.title,
    sourceType: src.sourceType,
    matchPeriod: src.matchPeriod ?? null,
    coins: Number(src.coins || 0),
    description: src.description,
    active: Boolean(src.active),
  };
}

export const RewardRule =
  mongoose.models.RewardRule || mongoose.model('RewardRule', rewardRuleSchema);
