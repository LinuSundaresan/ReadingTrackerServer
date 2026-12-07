import mongoose from 'mongoose';

export const CLUB_VISIBILITIES = ['public', 'private'];
export const CLUB_STATUSES = ['active', 'archived'];

const scheduleCheckpointSchema = new mongoose.Schema(
  {
    label: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    startChapter: {
      type: Number,
      min: 0,
      max: 10000,
      default: 0,
    },
    endChapter: {
      type: Number,
      min: 0,
      max: 10000,
      default: 0,
    },
    startDate: {
      type: Date,
      default: null,
    },
    targetDate: {
      type: Date,
      default: null,
    },
  },
  { _id: true },
);

const bookClubSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 120,
    },
    description: {
      type: String,
      default: null,
      trim: true,
      maxlength: 2000,
    },
    visibility: {
      type: String,
      enum: CLUB_VISIBILITIES,
      default: 'public',
      index: true,
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    featuredBookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Book',
      default: null,
    },
    readingSchedule: {
      type: [scheduleCheckpointSchema],
      default: [],
    },
    membersCount: {
      type: Number,
      default: 1,
      min: 0,
    },
    status: {
      type: String,
      enum: CLUB_STATUSES,
      default: 'active',
      index: true,
    },
  },
  { timestamps: true },
);

bookClubSchema.index({ visibility: 1, status: 1, createdAt: -1 });

export const BookClub = mongoose.models.BookClub || mongoose.model('BookClub', bookClubSchema);

export function sanitizeBookClub(doc, { membership = null } = {}) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const owner =
    obj.ownerId && typeof obj.ownerId === 'object' && obj.ownerId.username
      ? {
          id: String(obj.ownerId._id ?? obj.ownerId),
          username: obj.ownerId.username,
        }
      : null;
  const featuredBook =
    obj.featuredBookId && typeof obj.featuredBookId === 'object' && obj.featuredBookId.title
      ? {
          id: String(obj.featuredBookId._id ?? obj.featuredBookId),
          title: obj.featuredBookId.title,
        }
      : null;

  return {
    id: String(obj._id ?? obj.id),
    name: obj.name,
    description: obj.description ?? null,
    visibility: obj.visibility,
    ownerId: String(obj.ownerId?._id ?? obj.ownerId),
    owner,
    featuredBookId: obj.featuredBookId ? String(obj.featuredBookId._id ?? obj.featuredBookId) : null,
    featuredBook,
    readingSchedule: (obj.readingSchedule || []).map((item) => ({
      id: String(item._id ?? item.id),
      label: item.label,
      startChapter: Number(item.startChapter ?? 0),
      endChapter: Number(item.endChapter ?? 0),
      startDate: item.startDate ? new Date(item.startDate).toISOString() : null,
      targetDate: item.targetDate ? new Date(item.targetDate).toISOString() : null,
    })),
    membersCount: Number(obj.membersCount ?? 0),
    status: obj.status,
    myMembership: membership,
    createdAt: obj.createdAt ? new Date(obj.createdAt).toISOString() : null,
    updatedAt: obj.updatedAt ? new Date(obj.updatedAt).toISOString() : null,
  };
}
