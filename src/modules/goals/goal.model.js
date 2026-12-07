import mongoose from 'mongoose';

export const GOAL_METRICS = ['minutes', 'pages', 'books', 'sessions'];
export const GOAL_PERIODS = ['daily', 'weekly', 'monthly', 'yearly', 'custom'];
export const GOAL_STATUSES = ['active', 'paused', 'completed', 'archived'];

const goalHistorySchema = new mongoose.Schema(
  {
    action: {
      type: String,
      enum: ['created', 'edited', 'paused', 'resumed', 'period_completed', 'archived'],
      required: true,
    },
    previousTarget: { type: Number, default: null },
    newTarget: { type: Number, default: null },
    previousStatus: { type: String, default: null },
    newStatus: { type: String, default: null },
    effectiveDate: { type: String, default: null },
    note: { type: String, default: null, maxlength: 300 },
    recordedAt: { type: Date, default: () => new Date() },
  },
  { _id: false },
);

const readingGoalSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    metric: {
      type: String,
      enum: GOAL_METRICS,
      required: true,
    },
    period: {
      type: String,
      enum: GOAL_PERIODS,
      required: true,
    },
    target: {
      type: Number,
      required: true,
      min: 1,
      max: 100000,
    },
    scheduleDays: {
      type: [Number],
      default: () => [0, 1, 2, 3, 4, 5, 6],
    },
    timezone: {
      type: String,
      default: 'UTC',
      trim: true,
    },
    customStartDate: {
      type: String,
      default: null,
    },
    customEndDate: {
      type: String,
      default: null,
    },
    status: {
      type: String,
      enum: GOAL_STATUSES,
      default: 'active',
      index: true,
    },
    isOnboardingDefault: {
      type: Boolean,
      default: false,
    },
    onboardingDefaultKey: {
      type: String,
      default: null,
    },
    pausedAt: {
      type: Date,
      default: null,
    },
    history: {
      type: [goalHistorySchema],
      default: [],
    },
  },
  { timestamps: true },
);

readingGoalSchema.index({ userId: 1, status: 1 });
readingGoalSchema.index(
  { userId: 1, onboardingDefaultKey: 1 },
  {
    unique: true,
    partialFilterExpression: { onboardingDefaultKey: { $type: 'string' } },
  },
);

export const ReadingGoal =
  mongoose.models.ReadingGoal || mongoose.model('ReadingGoal', readingGoalSchema);

export function sanitizeReadingGoal(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    userId: String(src.userId),
    title: src.title,
    metric: src.metric,
    period: src.period,
    target: src.target,
    scheduleDays: Array.isArray(src.scheduleDays) ? [...src.scheduleDays] : [0, 1, 2, 3, 4, 5, 6],
    timezone: src.timezone || 'UTC',
    customStartDate: src.customStartDate ?? null,
    customEndDate: src.customEndDate ?? null,
    status: src.status || 'active',
    isOnboardingDefault: Boolean(src.isOnboardingDefault),
    onboardingDefaultKey: src.onboardingDefaultKey ?? null,
    pausedAt: src.pausedAt instanceof Date ? src.pausedAt.toISOString() : src.pausedAt ?? null,
    history: Array.isArray(src.history)
      ? src.history.map((h) => ({
          action: h.action,
          previousTarget: h.previousTarget ?? null,
          newTarget: h.newTarget ?? null,
          previousStatus: h.previousStatus ?? null,
          newStatus: h.newStatus ?? null,
          effectiveDate: h.effectiveDate ?? null,
          note: h.note ?? null,
          recordedAt: h.recordedAt instanceof Date ? h.recordedAt.toISOString() : h.recordedAt,
        }))
      : [],
    createdAt: src.createdAt instanceof Date ? src.createdAt.toISOString() : src.createdAt,
    updatedAt: src.updatedAt instanceof Date ? src.updatedAt.toISOString() : src.updatedAt,
  };
}
