import mongoose from 'mongoose';

export const CLUB_MEMBER_ROLES = ['owner', 'mod', 'member'];
export const CLUB_MEMBER_STATUSES = ['active', 'pending', 'rejected', 'left', 'removed'];

const clubMemberSchema = new mongoose.Schema(
  {
    clubId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BookClub',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    role: {
      type: String,
      enum: CLUB_MEMBER_ROLES,
      default: 'member',
    },
    status: {
      type: String,
      enum: CLUB_MEMBER_STATUSES,
      default: 'active',
      index: true,
    },
    joinedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true },
);

clubMemberSchema.index({ clubId: 1, userId: 1 }, { unique: true });

export const ClubMember =
  mongoose.models.ClubMember || mongoose.model('ClubMember', clubMemberSchema);

export function sanitizeClubMember(doc) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const userObj =
    obj.userId && typeof obj.userId === 'object' && obj.userId.username
      ? {
          id: String(obj.userId._id ?? obj.userId),
          username: obj.userId.username,
        }
      : null;

  return {
    id: String(obj._id ?? obj.id),
    clubId: String(obj.clubId),
    userId: String(obj.userId?._id ?? obj.userId),
    user: userObj,
    role: obj.role,
    status: obj.status,
    joinedAt: obj.joinedAt ? new Date(obj.joinedAt).toISOString() : null,
    createdAt: obj.createdAt ? new Date(obj.createdAt).toISOString() : null,
  };
}
