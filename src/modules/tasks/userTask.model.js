import mongoose from 'mongoose';
import {
  TASK_CRITERION_TYPES,
  TASK_DIFFICULTIES,
  TASK_PERIODS,
} from './taskTemplate.model.js';

export const USER_TASK_STATUSES = [
  'active',
  'completed',
  'skipped',
  'rest_day',
  'expired',
  'opted_out',
];

const ruleSnapshotSchema = new mongoose.Schema(
  {
    title: { type: String, required: true },
    description: { type: String, required: true },
    criterionType: { type: String, enum: TASK_CRITERION_TYPES, required: true },
    period: { type: String, enum: TASK_PERIODS, required: true },
    target: { type: Number, required: true, min: 1 },
    difficulty: { type: String, enum: TASK_DIFFICULTIES, required: true },
    rewardXp: { type: Number, required: true, min: 0 },
    templateVersion: { type: Number, required: true, min: 1 },
  },
  { _id: false },
);

const evaluationLogSchema = new mongoose.Schema(
  {
    recordedAt: { type: Date, default: () => new Date() },
    previousProgress: { type: Number, required: true },
    newProgress: { type: Number, required: true },
    previousStatus: { type: String, required: true },
    newStatus: { type: String, required: true },
    note: { type: String, default: null, maxlength: 300 },
  },
  { _id: false },
);

const userTaskSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    templateId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TaskTemplate',
      required: true,
    },
    templateKey: {
      type: String,
      required: true,
      trim: true,
    },
    templateVersion: {
      type: Number,
      required: true,
      min: 1,
    },
    difficulty: {
      type: String,
      enum: TASK_DIFFICULTIES,
      default: 'standard',
    },
    period: {
      type: String,
      enum: TASK_PERIODS,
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
    timezone: {
      type: String,
      default: 'UTC',
    },
    ruleSnapshot: {
      type: ruleSnapshotSchema,
      required: true,
    },
    progressValue: {
      type: Number,
      default: 0,
      min: 0,
    },
    targetValue: {
      type: Number,
      required: true,
      min: 1,
    },
    percentComplete: {
      type: Number,
      default: 0,
      min: 0,
    },
    status: {
      type: String,
      enum: USER_TASK_STATUSES,
      default: 'active',
      index: true,
    },
    isRestDay: {
      type: Boolean,
      default: false,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    skippedAt: {
      type: Date,
      default: null,
    },
    skipReason: {
      type: String,
      default: null,
      maxlength: 200,
    },
    rewardClaimed: {
      type: Boolean,
      default: false,
    },
    rewardEventKey: {
      type: String,
      default: null,
    },
    evaluationHistory: {
      type: [evaluationLogSchema],
      default: [],
    },
  },
  { timestamps: true },
);

// Guarantees zero duplicate assignments per user + template + calendar window
userTaskSchema.index(
  { userId: 1, templateKey: 1, windowStartDate: 1, period: 1 },
  { unique: true },
);

// Guarantees at most one reward event key per awarded task
userTaskSchema.index(
  { rewardEventKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      rewardClaimed: true,
      rewardEventKey: { $type: 'string' },
    },
  },
);

export const UserTask = mongoose.models.UserTask || mongoose.model('UserTask', userTaskSchema);

export function sanitizeUserTask(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    userId: String(src.userId),
    templateId: String(src.templateId),
    templateKey: src.templateKey,
    templateVersion: src.templateVersion,
    difficulty: src.difficulty,
    period: src.period,
    windowStartDate: src.windowStartDate,
    windowEndDate: src.windowEndDate,
    timezone: src.timezone,
    ruleSnapshot: {
      title: src.ruleSnapshot?.title || '',
      description: src.ruleSnapshot?.description || '',
      criterionType: src.ruleSnapshot?.criterionType || 'minutes',
      period: src.ruleSnapshot?.period || src.period,
      target: src.ruleSnapshot?.target ?? src.targetValue ?? 1,
      difficulty: src.ruleSnapshot?.difficulty || src.difficulty,
      rewardXp: src.ruleSnapshot?.rewardXp ?? 0,
      templateVersion: src.ruleSnapshot?.templateVersion ?? src.templateVersion ?? 1,
    },
    progressValue: src.progressValue ?? 0,
    targetValue: src.targetValue ?? 1,
    percentComplete: src.percentComplete ?? 0,
    status: src.status,
    isRestDay: Boolean(src.isRestDay),
    completedAt: src.completedAt instanceof Date ? src.completedAt.toISOString() : src.completedAt ?? null,
    skippedAt: src.skippedAt instanceof Date ? src.skippedAt.toISOString() : src.skippedAt ?? null,
    skipReason: src.skipReason ?? null,
    rewardClaimed: Boolean(src.rewardClaimed),
    rewardEventKey: src.rewardEventKey ?? null,
    evaluationHistory: Array.isArray(src.evaluationHistory)
      ? src.evaluationHistory.map((e) => ({
          recordedAt: e.recordedAt instanceof Date ? e.recordedAt.toISOString() : e.recordedAt ?? null,
          previousProgress: e.previousProgress,
          newProgress: e.newProgress,
          previousStatus: e.previousStatus,
          newStatus: e.newStatus,
          note: e.note ?? null,
        }))
      : [],
    createdAt: src.createdAt instanceof Date ? src.createdAt.toISOString() : src.createdAt ?? null,
    updatedAt: src.updatedAt instanceof Date ? src.updatedAt.toISOString() : src.updatedAt ?? null,
  };
}
