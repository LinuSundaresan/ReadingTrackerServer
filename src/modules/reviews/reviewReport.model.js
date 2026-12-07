import mongoose from 'mongoose';

export const REVIEW_REPORT_REASONS = ['spam', 'harassment', 'unmarked_spoiler', 'other'];

const reviewReportSchema = new mongoose.Schema(
  {
    reviewId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Review',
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
      enum: REVIEW_REPORT_REASONS,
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

reviewReportSchema.index({ reviewId: 1, reporterId: 1 }, { unique: true });

export const ReviewReport =
  mongoose.models.ReviewReport || mongoose.model('ReviewReport', reviewReportSchema);
