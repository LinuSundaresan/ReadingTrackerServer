import mongoose from 'mongoose';

const billingWebhookEventSchema = new mongoose.Schema(
  {
    eventId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      maxlength: 140,
    },
    provider: {
      type: String,
      required: true,
      trim: true,
      maxlength: 60,
    },
    eventType: {
      type: String,
      required: true,
      enum: ['checkout.completed', 'subscription.cancelled', 'charge.refunded'],
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['processed'],
      default: 'processed',
    },
    processedAt: {
      type: Date,
      default: () => new Date(),
    },
    payloadSummary: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
  },
  { timestamps: true },
);

export const BillingWebhookEvent =
  mongoose.models.BillingWebhookEvent ||
  mongoose.model('BillingWebhookEvent', billingWebhookEventSchema);
