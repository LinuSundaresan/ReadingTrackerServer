import mongoose from 'mongoose';

export const CLUB_MEETING_FORMATS = ['in_app_room', 'online_link'];
export const CLUB_MEETING_STATUSES = ['scheduled', 'cancelled', 'completed'];

const clubMeetingSchema = new mongoose.Schema(
  {
    clubId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BookClub',
      required: true,
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 140,
    },
    agenda: {
      type: String,
      default: null,
      trim: true,
      maxlength: 2000,
    },
    scheduledAt: {
      type: Date,
      required: true,
      index: true,
    },
    durationMinutes: {
      type: Number,
      min: 10,
      max: 480,
      default: 60,
    },
    timezone: {
      type: String,
      required: true,
      default: 'UTC',
      trim: true,
      maxlength: 100,
    },
    meetingFormat: {
      type: String,
      enum: CLUB_MEETING_FORMATS,
      default: 'in_app_room',
    },
    meetingUrl: {
      type: String,
      default: null,
      trim: true,
      maxlength: 500,
    },
    linkedRoomId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ReadingRoom',
      default: null,
    },
    status: {
      type: String,
      enum: CLUB_MEETING_STATUSES,
      default: 'scheduled',
      index: true,
    },
  },
  { timestamps: true },
);

export const ClubMeeting =
  mongoose.models.ClubMeeting || mongoose.model('ClubMeeting', clubMeetingSchema);

export function sanitizeClubMeeting(doc) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(obj._id ?? obj.id),
    clubId: String(obj.clubId),
    createdBy: String(obj.createdBy),
    title: obj.title,
    agenda: obj.agenda ?? null,
    scheduledAt: obj.scheduledAt ? new Date(obj.scheduledAt).toISOString() : null,
    durationMinutes: Number(obj.durationMinutes ?? 60),
    timezone: obj.timezone || 'UTC',
    meetingFormat: obj.meetingFormat,
    meetingUrl: obj.meetingUrl ?? null,
    linkedRoomId: obj.linkedRoomId ? String(obj.linkedRoomId) : null,
    status: obj.status,
    createdAt: obj.createdAt ? new Date(obj.createdAt).toISOString() : null,
    updatedAt: obj.updatedAt ? new Date(obj.updatedAt).toISOString() : null,
  };
}
