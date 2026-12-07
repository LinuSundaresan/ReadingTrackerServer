import mongoose from 'mongoose';

export const USER_ACHIEVEMENT_STATUSES = ['unlocked', 'revoked'];

const userAchievementSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    achievementId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Achievement',
      required: true,
    },
    achievementKey: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: USER_ACHIEVEMENT_STATUSES,
      default: 'unlocked',
    },
    unlockedAt: {
      type: Date,
      default: () => new Date(),
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    revocationReason: {
      type: String,
      default: null,
      maxlength: 300,
    },
    metricValueAtUnlock: {
      type: Number,
      default: 0,
    },
    rewardEventKey: {
      type: String,
      required: true,
    },
  },
  { timestamps: true },
);

userAchievementSchema.index({ userId: 1, achievementKey: 1 }, { unique: true });

export const UserAchievement =
  mongoose.models.UserAchievement ||
  mongoose.model('UserAchievement', userAchievementSchema);

export function sanitizeUserAchievement(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    userId: String(src.userId),
    achievementId: String(src.achievementId),
    achievementKey: src.achievementKey,
    status: src.status,
    unlockedAt:
      src.unlockedAt instanceof Date ? src.unlockedAt.toISOString() : src.unlockedAt ?? null,
    revokedAt:
      src.revokedAt instanceof Date ? src.revokedAt.toISOString() : src.revokedAt ?? null,
    revocationReason: src.revocationReason ?? null,
    metricValueAtUnlock: src.metricValueAtUnlock ?? 0,
    rewardEventKey: src.rewardEventKey,
  };
}
