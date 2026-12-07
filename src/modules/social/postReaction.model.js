import mongoose from 'mongoose';

export const REACTION_TYPES = ['like', 'celebrate', 'insightful', 'love'];

const postReactionSchema = new mongoose.Schema(
  {
    postId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Post',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: REACTION_TYPES,
      default: 'like',
    },
  },
  { timestamps: true },
);

postReactionSchema.index({ postId: 1, userId: 1 }, { unique: true });

export const PostReaction =
  mongoose.models.PostReaction || mongoose.model('PostReaction', postReactionSchema);
