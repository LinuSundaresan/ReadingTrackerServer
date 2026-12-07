import mongoose from 'mongoose';

export const SOCIAL_REPORT_REASONS = [
  'spam',
  'harassment',
  'unmarked_spoiler',
  'inappropriate',
  'other',
];

const socialReportSchema = new mongoose.Schema(
  {
    targetType: {
      type: String,
      enum: ['post', 'comment'],
      required: true,
      index: true,
    },
    targetId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    reporterId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    reason: {
      type: String,
      enum: SOCIAL_REPORT_REASONS,
      required: true,
    },
    details: {
      type: String,
      default: null,
      trim: true,
      maxlength: 1000,
    },
  },
  { timestamps: true },
);

socialReportSchema.index({ targetType: 1, targetId: 1, reporterId: 1 }, { unique: true });

export const SocialReport =
  mongoose.models.SocialReport || mongoose.model('SocialReport', socialReportSchema);
