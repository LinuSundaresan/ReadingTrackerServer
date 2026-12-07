import mongoose from 'mongoose';

export const PLAN_MODES = ['pages', 'minutes'];
export const PLAN_STATUSES = ['active', 'paused', 'completed'];

const scheduledDaySchema = new mongoose.Schema(
  {
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    plannedAmount: { type: Number, required: true, min: 0 },
    unit: { type: String, enum: ['pages', 'minutes'], required: true },
  },
  { _id: false },
);

const pendingRevisionSchema = new mongoose.Schema(
  {
    reason: { type: String, required: true },
    generatedAt: { type: Date, default: () => new Date() },
    missedDates: { type: [String], default: [] },
    remainingAmount: { type: Number, required: true, min: 0 },
    remainingDaysCount: { type: Number, required: true, min: 0 },
    perDayTarget: { type: Number, required: true, min: 0 },
    needsDeadlineExtension: { type: Boolean, default: false },
    message: { type: String, required: true },
    schedule: { type: [scheduledDaySchema], default: [] },
  },
  { _id: false },
);

const readingPlanSchema = new mongoose.Schema(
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
      index: true,
    },
    bookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Book',
      required: true,
    },
    readingCycleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ReadingCycle',
      default: null,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 140,
    },
    mode: {
      type: String,
      enum: PLAN_MODES,
      required: true,
    },
    isUnknownLength: {
      type: Boolean,
      default: false,
    },
    totalTargetPages: {
      type: Number,
      default: null,
      min: 0,
    },
    startPositionPages: {
      type: Number,
      default: 0,
      min: 0,
    },
    dailyMinutesTarget: {
      type: Number,
      default: 20,
      min: 1,
      max: 600,
    },
    startDate: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    deadlineDate: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    readingDaysOfWeek: {
      type: [Number],
      default: () => [0, 1, 2, 3, 4, 5, 6],
    },
    timezone: {
      type: String,
      default: 'UTC',
      trim: true,
    },
    status: {
      type: String,
      enum: PLAN_STATUSES,
      default: 'active',
      index: true,
    },
    activeSchedule: {
      type: [scheduledDaySchema],
      default: [],
    },
    pendingRevision: {
      type: pendingRevisionSchema,
      default: null,
    },
    lastAcceptedAt: {
      type: Date,
      default: () => new Date(),
    },
  },
  { timestamps: true },
);

readingPlanSchema.index({ userId: 1, status: 1, createdAt: -1 });

export const ReadingPlan =
  mongoose.models.ReadingPlan || mongoose.model('ReadingPlan', readingPlanSchema);

export function sanitizeReadingPlan(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    userId: String(src.userId),
    userBookId: String(src.userBookId),
    bookId: String(src.bookId),
    readingCycleId: src.readingCycleId ? String(src.readingCycleId) : null,
    title: src.title,
    mode: src.mode,
    isUnknownLength: Boolean(src.isUnknownLength),
    totalTargetPages: src.totalTargetPages ?? null,
    startPositionPages: src.startPositionPages ?? 0,
    dailyMinutesTarget: src.dailyMinutesTarget ?? 20,
    startDate: src.startDate,
    deadlineDate: src.deadlineDate,
    readingDaysOfWeek: Array.isArray(src.readingDaysOfWeek) ? [...src.readingDaysOfWeek] : [],
    timezone: src.timezone || 'UTC',
    status: src.status || 'active',
    activeSchedule: Array.isArray(src.activeSchedule) ? src.activeSchedule : [],
    pendingRevision: src.pendingRevision
      ? {
          ...src.pendingRevision,
          generatedAt:
            src.pendingRevision.generatedAt instanceof Date
              ? src.pendingRevision.generatedAt.toISOString()
              : src.pendingRevision.generatedAt,
        }
      : null,
    lastAcceptedAt:
      src.lastAcceptedAt instanceof Date
        ? src.lastAcceptedAt.toISOString()
        : src.lastAcceptedAt ?? null,
    createdAt: src.createdAt instanceof Date ? src.createdAt.toISOString() : src.createdAt,
    updatedAt: src.updatedAt instanceof Date ? src.updatedAt.toISOString() : src.updatedAt,
  };
}
