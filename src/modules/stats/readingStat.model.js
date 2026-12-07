import mongoose from 'mongoose';

const dailyReadingStatSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    date: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
      index: true,
    },
    activeSeconds: {
      type: Number,
      default: 0,
      min: 0,
    },
    printActiveSeconds: {
      type: Number,
      default: 0,
      min: 0,
    },
    audioSeconds: {
      type: Number,
      default: 0,
      min: 0,
    },
    pageDelta: {
      type: Number,
      default: 0,
      min: 0,
    },
    eligibleSpeedSeconds: {
      type: Number,
      default: 0,
      min: 0,
    },
    eligibleSpeedPages: {
      type: Number,
      default: 0,
      min: 0,
    },
    sessionCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    completedCyclesCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    uniqueBookIds: {
      type: [mongoose.Schema.Types.ObjectId],
      ref: 'Book',
      default: [],
    },
  },
  { timestamps: true },
);

dailyReadingStatSchema.index({ userId: 1, date: 1 }, { unique: true });

export const DailyReadingStat =
  mongoose.models.DailyReadingStat ||
  mongoose.model('DailyReadingStat', dailyReadingStatSchema);
