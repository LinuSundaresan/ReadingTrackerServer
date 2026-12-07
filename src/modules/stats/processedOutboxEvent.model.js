import mongoose from 'mongoose';

const processedOutboxEventSchema = new mongoose.Schema(
  {
    consumerName: {
      type: String,
      required: true,
      trim: true,
    },
    outboxEventId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ReadingOutboxEvent',
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    eventType: {
      type: String,
      required: true,
    },
    idempotencyKey: {
      type: String,
      default: null,
    },
    processedAt: {
      type: Date,
      default: () => new Date(),
    },
  },
  { timestamps: false },
);

processedOutboxEventSchema.index({ consumerName: 1, outboxEventId: 1 }, { unique: true });
processedOutboxEventSchema.index(
  { consumerName: 1, userId: 1, eventType: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  },
);

export const ProcessedOutboxEvent =
  mongoose.models.ProcessedOutboxEvent ||
  mongoose.model('ProcessedOutboxEvent', processedOutboxEventSchema);
