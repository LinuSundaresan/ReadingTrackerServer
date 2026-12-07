import mongoose from 'mongoose';

export const ROOM_SCOPES = ['public', 'club', 'invite_only'];
export const ROOM_STATUSES = ['open', 'closed'];

const readingRoomSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    description: {
      type: String,
      default: null,
      trim: true,
      maxlength: 1000,
    },
    scope: {
      type: String,
      enum: ROOM_SCOPES,
      default: 'public',
      index: true,
    },
    clubId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BookClub',
      default: null,
      index: true,
    },
    hostId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    ambientPreset: {
      type: String,
      enum: ['none', 'rain_soft', 'library_hearth', 'forest_wind'],
      default: 'rain_soft',
    },
    maxCapacity: {
      type: Number,
      min: 2,
      max: 200,
      default: 40,
    },
    allowedUserIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      default: [],
    },
    status: {
      type: String,
      enum: ROOM_STATUSES,
      default: 'open',
      index: true,
    },
  },
  { timestamps: true },
);

export const ReadingRoom =
  mongoose.models.ReadingRoom || mongoose.model('ReadingRoom', readingRoomSchema);

export function sanitizeReadingRoom(doc, { activeCount = 0 } = {}) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const host =
    obj.hostId && typeof obj.hostId === 'object' && obj.hostId.username
      ? { id: String(obj.hostId._id ?? obj.hostId), username: obj.hostId.username }
      : null;

  return {
    id: String(obj._id ?? obj.id),
    name: obj.name,
    description: obj.description ?? null,
    scope: obj.scope,
    clubId: obj.clubId ? String(obj.clubId) : null,
    hostId: String(obj.hostId?._id ?? obj.hostId),
    host,
    ambientPreset: obj.ambientPreset || 'rain_soft',
    maxCapacity: Number(obj.maxCapacity ?? 40),
    allowedUserIds: (obj.allowedUserIds || []).map((id) => String(id)),
    status: obj.status,
    activeParticipantsCount: activeCount,
    createdAt: obj.createdAt ? new Date(obj.createdAt).toISOString() : null,
  };
}
