import mongoose from 'mongoose';

export const CYCLE_STATUSES = ['active', 'completed', 'abandoned'];
export const PROGRESS_UNITS = ['page', 'percentage', 'audio_seconds'];

const editionSnapshotSchema = new mongoose.Schema(
  {
    editionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BookEdition',
      default: null,
    },
    title: { type: String, default: null },
    format: { type: String, default: 'unknown' },
    isbn13: { type: String, default: null },
    language: { type: String, default: null },
    pageCount: { type: Number, default: null },
    audioDurationSeconds: { type: Number, default: null },
  },
  { _id: false },
);

const progressAuditSchema = new mongoose.Schema(
  {
    previousPosition: { type: Number, required: true },
    newPosition: { type: Number, required: true },
    previousUnit: { type: String, enum: PROGRESS_UNITS, required: true },
    newUnit: { type: String, enum: PROGRESS_UNITS, required: true },
    previousTotal: { type: Number, default: null },
    newTotal: { type: Number, default: null },
    previousEditionId: { type: String, default: null },
    newEditionId: { type: String, default: null },
    note: { type: String, default: null, maxlength: 300 },
    recordedAt: { type: Date, default: () => new Date() },
  },
  { _id: false },
);

const readingCycleSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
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
    editionSnapshot: {
      type: editionSnapshotSchema,
      default: () => ({}),
    },
    cycleNumber: {
      type: Number,
      required: true,
      min: 1,
    },
    isReread: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      enum: CYCLE_STATUSES,
      default: 'active',
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    unit: {
      type: String,
      enum: PROGRESS_UNITS,
      default: 'page',
    },
    currentPosition: {
      type: Number,
      default: 0,
      min: 0,
    },
    total: {
      type: Number,
      default: null,
      min: 1,
    },
    startedAt: {
      type: Date,
      default: () => new Date(),
    },
    endedAt: {
      type: Date,
      default: null,
    },
    completionNote: {
      type: String,
      default: null,
      trim: true,
      maxlength: 500,
    },
    abandonReason: {
      type: String,
      default: null,
      trim: true,
      maxlength: 500,
    },
    progressAudit: {
      type: [progressAuditSchema],
      default: [],
    },
  },
  { timestamps: true },
);

// Non-unique lookup index for userBookId & user cycle history queries
readingCycleSchema.index({ userBookId: 1, cycleNumber: -1 });
readingCycleSchema.index({ userId: 1, status: 1, updatedAt: -1 });

// Enforce at most one active reading cycle per UserBook
readingCycleSchema.index(
  { userBookId: 1 },
  { unique: true, partialFilterExpression: { isActive: true } },
);

export function computePercentComplete({ unit, currentPosition, total }) {
  const pos = Number(currentPosition ?? 0);
  if (unit === 'percentage') {
    return Math.min(100, Math.max(0, Math.round(pos * 10) / 10));
  }
  if (typeof total === 'number' && total > 0) {
    return Math.min(100, Math.max(0, Math.round((pos / total) * 1000) / 10));
  }
  return null;
}

export function sanitizeReadingCycle(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const snap = src.editionSnapshot || {};

  return {
    id: String(src._id ?? src.id),
    userId: String(src.userId),
    userBookId: String(src.userBookId),
    bookId: String(src.bookId),
    editionId: src.editionId ? String(src.editionId) : null,
    editionSnapshot: {
      editionId: snap.editionId ? String(snap.editionId) : null,
      title: snap.title ?? null,
      format: snap.format ?? 'unknown',
      isbn13: snap.isbn13 ?? null,
      language: snap.language ?? null,
      pageCount: snap.pageCount ?? null,
      audioDurationSeconds: snap.audioDurationSeconds ?? null,
    },
    cycleNumber: src.cycleNumber ?? 1,
    isReread: Boolean(src.isReread),
    status: src.status,
    isActive: Boolean(src.isActive),
    unit: src.unit,
    currentPosition: src.currentPosition ?? 0,
    total: src.total ?? null,
    percentComplete: computePercentComplete({
      unit: src.unit,
      currentPosition: src.currentPosition,
      total: src.total,
    }),
    startedAt: src.startedAt ? new Date(src.startedAt).toISOString() : null,
    endedAt: src.endedAt ? new Date(src.endedAt).toISOString() : null,
    completionNote: src.completionNote ?? null,
    abandonReason: src.abandonReason ?? null,
    progressAudit: Array.isArray(src.progressAudit)
      ? src.progressAudit.map((entry) => ({
          previousPosition: entry.previousPosition,
          newPosition: entry.newPosition,
          previousUnit: entry.previousUnit,
          newUnit: entry.newUnit,
          previousTotal: entry.previousTotal ?? null,
          newTotal: entry.newTotal ?? null,
          previousEditionId: entry.previousEditionId ?? null,
          newEditionId: entry.newEditionId ?? null,
          note: entry.note ?? null,
          recordedAt: entry.recordedAt ? new Date(entry.recordedAt).toISOString() : null,
        }))
      : [],
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
    updatedAt: src.updatedAt ? new Date(src.updatedAt).toISOString() : null,
  };
}

export const ReadingCycle =
  mongoose.models.ReadingCycle || mongoose.model('ReadingCycle', readingCycleSchema);
