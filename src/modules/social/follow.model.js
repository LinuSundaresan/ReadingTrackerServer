import mongoose from 'mongoose';

const followSchema = new mongoose.Schema(
  {
    followerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    followeeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
  },
  { timestamps: true },
);

followSchema.index({ followerId: 1, followeeId: 1 }, { unique: true });

export function sanitizeFollow(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    followerId: String(src.followerId?._id ?? src.followerId),
    followeeId: String(src.followeeId?._id ?? src.followeeId),
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
  };
}

export const Follow = mongoose.models.Follow || mongoose.model('Follow', followSchema);
