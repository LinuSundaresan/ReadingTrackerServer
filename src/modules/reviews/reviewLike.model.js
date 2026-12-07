import mongoose from 'mongoose';

const reviewLikeSchema = new mongoose.Schema(
  {
    reviewId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Review',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
  },
  { timestamps: true },
);

reviewLikeSchema.index({ reviewId: 1, userId: 1 }, { unique: true });

export const ReviewLike =
  mongoose.models.ReviewLike || mongoose.model('ReviewLike', reviewLikeSchema);
