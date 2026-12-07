import mongoose from 'mongoose';

export const FOLLOW_REQUEST_STATUSES = ['pending', 'accepted', 'rejected'];

const followRequestSchema = new mongoose.Schema(
  {
    requesterId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    targetId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: FOLLOW_REQUEST_STATUSES,
      default: 'pending',
      index: true,
    },
    respondedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true },
);

followRequestSchema.index(
  { requesterId: 1, targetId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'pending' },
  },
);

export function sanitizeFollowRequest(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const requester =
    typeof src.requesterId === 'object' && src.requesterId !== null && src.requesterId.username
      ? {
          id: String(src.requesterId._id),
          username: src.requesterId.username,
          profileVisibility: src.requesterId.preferences?.privacy?.profileVisibility || 'private',
        }
      : null;
  const target =
    typeof src.targetId === 'object' && src.targetId !== null && src.targetId.username
      ? {
          id: String(src.targetId._id),
          username: src.targetId.username,
          profileVisibility: src.targetId.preferences?.privacy?.profileVisibility || 'private',
        }
      : null;

  return {
    id: String(src._id ?? src.id),
    requesterId: String(src.requesterId?._id ?? src.requesterId),
    targetId: String(src.targetId?._id ?? src.targetId),
    requester,
    target,
    status: src.status,
    respondedAt: src.respondedAt ? new Date(src.respondedAt).toISOString() : null,
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
  };
}

export const FollowRequest =
  mongoose.models.FollowRequest || mongoose.model('FollowRequest', followRequestSchema);
