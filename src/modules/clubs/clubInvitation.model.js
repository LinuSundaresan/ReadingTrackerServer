import mongoose from 'mongoose';

export const CLUB_INVITE_STATUSES = ['pending', 'accepted', 'declined', 'revoked'];

const clubInvitationSchema = new mongoose.Schema(
  {
    clubId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BookClub',
      required: true,
      index: true,
    },
    inviterId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    inviteeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: CLUB_INVITE_STATUSES,
      default: 'pending',
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  { timestamps: true },
);

clubInvitationSchema.index(
  { clubId: 1, inviteeId: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
);

export const ClubInvitation =
  mongoose.models.ClubInvitation || mongoose.model('ClubInvitation', clubInvitationSchema);

export function sanitizeClubInvitation(doc) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const club =
    obj.clubId && typeof obj.clubId === 'object' && obj.clubId.name
      ? {
          id: String(obj.clubId._id ?? obj.clubId),
          name: obj.clubId.name,
          visibility: obj.clubId.visibility,
        }
      : null;
  const inviter =
    obj.inviterId && typeof obj.inviterId === 'object' && obj.inviterId.username
      ? {
          id: String(obj.inviterId._id ?? obj.inviterId),
          username: obj.inviterId.username,
        }
      : null;
  const invitee =
    obj.inviteeId && typeof obj.inviteeId === 'object' && obj.inviteeId.username
      ? {
          id: String(obj.inviteeId._id ?? obj.inviteeId),
          username: obj.inviteeId.username,
        }
      : null;

  return {
    id: String(obj._id ?? obj.id),
    clubId: String(obj.clubId?._id ?? obj.clubId),
    club,
    inviterId: String(obj.inviterId?._id ?? obj.inviterId),
    inviter,
    inviteeId: String(obj.inviteeId?._id ?? obj.inviteeId),
    invitee,
    status: obj.status,
    expiresAt: obj.expiresAt ? new Date(obj.expiresAt).toISOString() : null,
    createdAt: obj.createdAt ? new Date(obj.createdAt).toISOString() : null,
  };
}
