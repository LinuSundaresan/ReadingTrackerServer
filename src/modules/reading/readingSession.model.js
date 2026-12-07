import mongoose from 'mongoose';
import { PROGRESS_UNITS } from './readingCycle.model.js';
import { computeLiveElapsedSeconds } from './sessionTime.js';

export const SESSION_STATUSES = ['active', 'paused', 'completed', 'cancelled'];
export const SESSION_MODES = ['stopwatch', 'pomodoro'];
export const AMBIENT_SOUNDS = ['none', 'rain_soft', 'library_hearth', 'forest_wind'];
export const SESSION_MOODS = ['focused', 'relaxed', 'inspired', 'tired', 'neutral'];

const activeSegmentSchema = new mongoose.Schema(
  {
    startedAt: { type: Date, required: true },
    endedAt: { type: Date, required: true },
  },
  { _id: false },
);

const dailyBucketSchema = new mongoose.Schema(
  {
    date: { type: String, required: true },
    seconds: { type: Number, required: true, min: 0 },
    timezone: { type: String, required: true },
  },
  { _id: false },
);

const sessionAuditSchema = new mongoose.Schema(
  {
    action: {
      type: String,
      enum: ['manual_create', 'edit', 'delete'],
      required: true,
    },
    previousValues: { type: mongoose.Schema.Types.Mixed, default: null },
    newValues: { type: mongoose.Schema.Types.Mixed, default: null },
    reason: { type: String, default: null, maxlength: 300 },
    recordedAt: { type: Date, default: () => new Date() },
  },
  { _id: false },
);

const readingSessionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    cycleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ReadingCycle',
      required: true,
      index: true,
    },
    userBookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'UserBook',
      required: true,
    },
    bookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Book',
      required: true,
      index: true,
    },
    editionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BookEdition',
      default: null,
    },
    status: {
      type: String,
      enum: SESSION_STATUSES,
      default: 'active',
      index: true,
    },
    isOpen: {
      type: Boolean,
      default: true,
      index: true,
    },
    isManual: {
      type: Boolean,
      default: false,
    },
    startedAt: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
    activeSegmentStartedAt: {
      type: Date,
      default: null,
    },
    pausedAt: {
      type: Date,
      default: null,
    },
    endedAt: {
      type: Date,
      default: null,
    },
    accumulatedActiveSeconds: {
      type: Number,
      default: 0,
      min: 0,
    },
    activeSeconds: {
      type: Number,
      default: 0,
      min: 0,
    },
    activeSegments: {
      type: [activeSegmentSchema],
      default: [],
    },
    timezone: {
      type: String,
      default: 'UTC',
      trim: true,
    },
    dailyBuckets: {
      type: [dailyBucketSchema],
      default: [],
    },
    progressStart: {
      type: Number,
      default: null,
      min: 0,
    },
    progressEnd: {
      type: Number,
      default: null,
      min: 0,
    },
    progressDelta: {
      type: Number,
      default: 0,
      min: 0,
    },
    progressUnit: {
      type: String,
      enum: PROGRESS_UNITS,
      default: null,
    },
    progressAttributedDate: {
      type: String,
      default: null,
    },
    mode: {
      type: String,
      enum: SESSION_MODES,
      default: 'stopwatch',
    },
    pomodoroConfig: {
      focusMinutes: { type: Number, default: 25, min: 5, max: 120 },
      breakMinutes: { type: Number, default: 5, min: 1, max: 30 },
    },
    ambientSound: {
      type: String,
      enum: AMBIENT_SOUNDS,
      default: 'none',
    },
    isMuted: {
      type: Boolean,
      default: false,
    },
    mood: {
      type: String,
      enum: SESSION_MOODS,
      default: null,
    },
    note: {
      type: String,
      default: null,
      trim: true,
      maxlength: 1000,
    },
    finishIdempotencyKey: {
      type: String,
      default: null,
      trim: true,
      maxlength: 128,
    },
    version: {
      type: Number,
      default: 1,
      min: 1,
    },
    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    auditLog: {
      type: [sessionAuditSchema],
      default: [],
    },
  },
  { timestamps: true },
);

// Enforce at most one open (active or paused) timer session per user
readingSessionSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { isOpen: true } },
);

// Enforce idempotency key uniqueness for completed sessions per user
readingSessionSchema.index(
  { userId: 1, finishIdempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { finishIdempotencyKey: { $type: 'string' } },
  },
);

// Query-aligned indexes for paginated reading session history & outbox/timer scans
readingSessionSchema.index({ userId: 1, deletedAt: 1, status: 1, startedAt: -1 });
readingSessionSchema.index({ userId: 1, deletedAt: 1, endedAt: -1 });

export function sanitizeReadingSession(doc, { now = new Date() } = {}) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const liveElapsed =
    src.status === 'active' || src.status === 'paused'
      ? computeLiveElapsedSeconds(src, now)
      : Number(src.activeSeconds ?? src.accumulatedActiveSeconds ?? 0);

  return {
    id: String(src._id ?? src.id),
    userId: String(src.userId),
    cycleId: String(src.cycleId),
    userBookId: String(src.userBookId),
    bookId: String(src.bookId),
    editionId: src.editionId ? String(src.editionId) : null,
    status: src.status,
    isOpen: Boolean(src.isOpen),
    isManual: Boolean(src.isManual),
    startedAt: src.startedAt ? new Date(src.startedAt).toISOString() : null,
    activeSegmentStartedAt: src.activeSegmentStartedAt
      ? new Date(src.activeSegmentStartedAt).toISOString()
      : null,
    pausedAt: src.pausedAt ? new Date(src.pausedAt).toISOString() : null,
    endedAt: src.endedAt ? new Date(src.endedAt).toISOString() : null,
    accumulatedActiveSeconds: src.accumulatedActiveSeconds ?? 0,
    activeSeconds: src.activeSeconds ?? liveElapsed,
    elapsedSeconds: liveElapsed,
    timezone: src.timezone ?? 'UTC',
    dailyBuckets: Array.isArray(src.dailyBuckets)
      ? src.dailyBuckets.map((b) => ({
          date: b.date,
          seconds: b.seconds,
          timezone: b.timezone,
        }))
      : [],
    progressStart: src.progressStart ?? null,
    progressEnd: src.progressEnd ?? null,
    progressDelta: src.progressDelta ?? 0,
    progressUnit: src.progressUnit ?? null,
    progressAttributedDate: src.progressAttributedDate ?? null,
    mode: src.mode ?? 'stopwatch',
    pomodoroConfig: {
      focusMinutes: src.pomodoroConfig?.focusMinutes ?? 25,
      breakMinutes: src.pomodoroConfig?.breakMinutes ?? 5,
    },
    ambientSound: src.ambientSound ?? 'none',
    isMuted: Boolean(src.isMuted),
    mood: src.mood ?? null,
    note: src.note ?? null,
    finishIdempotencyKey: src.finishIdempotencyKey ?? null,
    version: src.version ?? 1,
    isDeleted: Boolean(src.isDeleted),
    deletedAt: src.deletedAt ? new Date(src.deletedAt).toISOString() : null,
    auditLog: Array.isArray(src.auditLog)
      ? src.auditLog.map((entry) => ({
          action: entry.action,
          previousValues: entry.previousValues ?? null,
          newValues: entry.newValues ?? null,
          reason: entry.reason ?? null,
          recordedAt: entry.recordedAt ? new Date(entry.recordedAt).toISOString() : null,
        }))
      : [],
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
    updatedAt: src.updatedAt ? new Date(src.updatedAt).toISOString() : null,
  };
}

export const ReadingSession =
  mongoose.models.ReadingSession || mongoose.model('ReadingSession', readingSessionSchema);
