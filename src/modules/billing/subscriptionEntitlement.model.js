import mongoose from 'mongoose';

const subscriptionEntitlementSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    tier: {
      type: String,
      enum: ['free', 'premium'],
      default: 'free',
    },
    status: {
      type: String,
      enum: ['inactive', 'active', 'cancelled', 'refunded'],
      default: 'inactive',
      index: true,
    },
    planKey: {
      type: String,
      enum: ['free', 'premium_monthly', 'premium_yearly'],
      default: 'free',
    },
    provider: {
      type: String,
      enum: ['none', 'sandbox_hmac', 'admin_grant'],
      default: 'none',
    },
    externalSubscriptionId: {
      type: String,
      default: null,
      trim: true,
    },
    lastCheckoutId: {
      type: String,
      default: null,
      trim: true,
    },
    currentPeriodStart: {
      type: Date,
      default: null,
    },
    currentPeriodEnd: {
      type: Date,
      default: null,
    },
    cancelAtPeriodEnd: {
      type: Boolean,
      default: false,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    refundedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true },
);

export function isEntitlementActive(doc, now = new Date()) {
  if (!doc) return false;
  if (doc.tier !== 'premium' || doc.status !== 'active') return false;
  if (doc.currentPeriodEnd && new Date(doc.currentPeriodEnd).getTime() <= now.getTime()) {
    return false;
  }
  return true;
}

export function sanitizeEntitlement(doc) {
  if (!doc) {
    return {
      tier: 'free',
      status: 'inactive',
      planKey: 'free',
      provider: 'none',
      active: false,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      cancelledAt: null,
      refundedAt: null,
    };
  }
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const active = isEntitlementActive(src);
  return {
    id: String(src._id ?? src.id ?? src.userId),
    tier: active ? 'premium' : 'free',
    status: src.status || 'inactive',
    planKey: src.planKey || 'free',
    provider: src.provider || 'none',
    active,
    externalSubscriptionId: src.externalSubscriptionId || null,
    currentPeriodStart: src.currentPeriodStart ? new Date(src.currentPeriodStart).toISOString() : null,
    currentPeriodEnd: src.currentPeriodEnd ? new Date(src.currentPeriodEnd).toISOString() : null,
    cancelAtPeriodEnd: Boolean(src.cancelAtPeriodEnd),
    cancelledAt: src.cancelledAt ? new Date(src.cancelledAt).toISOString() : null,
    refundedAt: src.refundedAt ? new Date(src.refundedAt).toISOString() : null,
  };
}

export const SubscriptionEntitlement =
  mongoose.models.SubscriptionEntitlement ||
  mongoose.model('SubscriptionEntitlement', subscriptionEntitlementSchema);
