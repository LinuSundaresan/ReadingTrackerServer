import mongoose from 'mongoose';

const aiUsageDailySchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    dateUtc: {
      type: String,
      required: true,
      trim: true,
    },
    requestsCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    tokensUsed: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true },
);

aiUsageDailySchema.index({ userId: 1, dateUtc: 1 }, { unique: true });

export const AiUsageDaily =
  mongoose.models.AiUsageDaily || mongoose.model('AiUsageDaily', aiUsageDailySchema);
