import mongoose from 'mongoose';
import { NOTIFICATION_CATEGORIES } from './notification.model.js';

export const OUTBOX_JOB_STATUSES = [
  'pending',
  'processing',
  'delivered',
  'cancelled',
  'dead_letter',
];

const notificationOutboxSchema = new mongoose.Schema(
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
    },
    sourceType: {
      type: String,
      default: null,
      index: true,
    },
    sourceId: {
      type: String,
      default: null,
      index: true,
    },
    dedupKey: {
      type: String,
      required: true,
      unique: true,
    },
    payload: {
      title: { type: String, required: true, maxlength: 160 },
      body: { type: String, required: true, maxlength: 1000 },
      actionUrl: { type: String, default: null, maxlength: 300 },
    },
    channelsRequested: {
      inApp: { type: Boolean, default: true },
      push: { type: Boolean, default: false },
      email: { type: Boolean, default: false },
    },
    scheduledFor: {
      type: Date,
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: OUTBOX_JOB_STATUSES,
      default: 'pending',
      index: true,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    maxAttempts: {
      type: Number,
      default: 3,
      min: 1,
      max: 10,
    },
    nextRetryAt: {
      type: Date,
      default: null,
      index: true,
    },
    lastError: {
      type: String,
      default: null,
    },
    deadLetterReason: {
      type: String,
      default: null,
    },
    processedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true },
);

notificationOutboxSchema.index({ status: 1, scheduledFor: 1, nextRetryAt: 1 });
notificationOutboxSchema.index({ userId: 1, sourceType: 1, sourceId: 1, status: 1 });

export const NotificationOutboxJob =
  mongoose.models.NotificationOutboxJob ||
  mongoose.model('NotificationOutboxJob', notificationOutboxSchema);
