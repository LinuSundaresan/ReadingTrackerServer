import mongoose from 'mongoose';
import { GOAL_METRICS, GOAL_PERIODS } from './goal.model.js';

const goalPeriodSnapshotSchema = new mongoose.Schema(
  {
    goalId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ReadingGoal',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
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
    windowStartDate: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    windowEndDate: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    targetAtWindow: {
      type: Number,
      required: true,
      min: 1,
    },
    achievedValue: {
      type: Number,
      default: 0,
      min: 0,
    },
    percentComplete: {
      type: Number,
      default: 0,
      min: 0,
    },
    isCompleted: {
      type: Boolean,
      default: false,
    },
    wasPaused: {
      type: Boolean,
      default: false,
    },
    finalizedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true },
);

goalPeriodSnapshotSchema.index({ goalId: 1, windowStartDate: 1 }, { unique: true });

export const GoalPeriodSnapshot =
  mongoose.models.GoalPeriodSnapshot ||
  mongoose.model('GoalPeriodSnapshot', goalPeriodSnapshotSchema);

export function sanitizeGoalPeriodSnapshot(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    goalId: String(src.goalId),
    metric: src.metric,
    period: src.period,
    windowStartDate: src.windowStartDate,
    windowEndDate: src.windowEndDate,
    targetAtWindow: src.targetAtWindow,
    achievedValue: src.achievedValue,
    percentComplete: src.percentComplete,
    isCompleted: Boolean(src.isCompleted),
    wasPaused: Boolean(src.wasPaused),
    finalizedAt:
      src.finalizedAt instanceof Date ? src.finalizedAt.toISOString() : src.finalizedAt ?? null,
  };
}
