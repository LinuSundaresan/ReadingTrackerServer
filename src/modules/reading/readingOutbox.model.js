import mongoose from 'mongoose';

const readingOutboxEventSchema = new mongoose.Schema(
  {
    eventType: {
      type: String,
      enum: [
        'ReadingSessionCompleted',
        'ReadingSessionManualCreated',
        'ReadingSessionUpdated',
        'ReadingSessionDeleted',
        'ReadingCycleCompleted',
      ],
      required: true,
      index: true,
    },
    aggregateType: {
      type: String,
      enum: ['ReadingSession', 'ReadingCycle'],
      default: 'ReadingSession',
      required: true,
    },
    aggregateId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    idempotencyKey: {
      type: String,
      default: null,
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    status: {
      type: String,
      enum: ['pending', 'processed'],
      default: 'pending',
      index: true,
    },
    occurredAt: {
      type: Date,
      default: () => new Date(),
    },
  },
  { timestamps: true },
);

readingOutboxEventSchema.index(
  { aggregateId: 1, eventType: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  },
);

export const ReadingOutboxEvent =
  mongoose.models.ReadingOutboxEvent ||
  mongoose.model('ReadingOutboxEvent', readingOutboxEventSchema);
