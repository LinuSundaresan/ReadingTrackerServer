import mongoose from 'mongoose';

const userWalletSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    balance: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    lifetimeEarned: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    lifetimeSpent: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true },
);

const coinTransactionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ['earn', 'spend', 'adjustment'],
      required: true,
    },
    amount: {
      type: Number,
      required: true,
    },
    balanceAfter: {
      type: Number,
      required: true,
      min: 0,
    },
    sourceType: {
      type: String,
      enum: ['task', 'achievement', 'event', 'purchase', 'starter'],
      required: true,
    },
    sourceRefId: {
      type: String,
      default: null,
      trim: true,
    },
    rewardRuleKey: {
      type: String,
      default: null,
      trim: true,
    },
    transactionKey: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    summary: {
      type: String,
      required: true,
      trim: true,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  { timestamps: true },
);

coinTransactionSchema.index({ userId: 1, createdAt: -1 });

export function sanitizeCoinTransaction(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    userId: String(src.userId),
    type: src.type,
    amount: Number(src.amount || 0),
    balanceAfter: Number(src.balanceAfter || 0),
    sourceType: src.sourceType,
    sourceRefId: src.sourceRefId ?? null,
    rewardRuleKey: src.rewardRuleKey ?? null,
    transactionKey: src.transactionKey,
    summary: src.summary,
    metadata: src.metadata || {},
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
  };
}

export const UserWallet =
  mongoose.models.UserWallet || mongoose.model('UserWallet', userWalletSchema);

export const CoinTransaction =
  mongoose.models.CoinTransaction || mongoose.model('CoinTransaction', coinTransactionSchema);
