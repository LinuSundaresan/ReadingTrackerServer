import mongoose from 'mongoose';

export const COMMENT_MODERATION_STATUSES = ['active', 'hidden', 'deleted'];

const postCommentSchema = new mongoose.Schema(
  {
    postId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Post',
      required: true,
      index: true,
    },
    authorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1500,
    },
    moderationStatus: {
      type: String,
      enum: COMMENT_MODERATION_STATUSES,
      default: 'active',
      index: true,
    },
    reportCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true },
);

postCommentSchema.index({ postId: 1, createdAt: 1, _id: 1 });

export function sanitizePostComment(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const authorPopulated =
    typeof src.authorId === 'object' && src.authorId !== null && src.authorId.username;

  return {
    id: String(src._id ?? src.id),
    postId: String(src.postId?._id ?? src.postId),
    authorId: authorPopulated ? String(src.authorId._id) : String(src.authorId),
    author: authorPopulated
      ? {
          id: String(src.authorId._id),
          username: src.authorId.username,
          profileVisibility: src.authorId.preferences?.privacy?.profileVisibility || 'private',
        }
      : null,
    text: src.text,
    moderationStatus: src.moderationStatus || 'active',
    reportCount: Number(src.reportCount || 0),
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
    updatedAt: src.updatedAt ? new Date(src.updatedAt).toISOString() : null,
  };
}

export const PostComment =
  mongoose.models.PostComment || mongoose.model('PostComment', postCommentSchema);
