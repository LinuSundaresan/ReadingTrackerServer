import mongoose from 'mongoose';

const buddyParticipantSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    status: {
      type: String,
      enum: ['invited', 'joined', 'left'],
      default: 'joined',
    },
    // Buddy reads share ONLY opted-in progress; defaults strictly to false
    shareProgress: {
      type: Boolean,
      default: false,
    },
    spoilerChapter: {
      type: Number,
      min: 0,
      max: 10000,
      default: 0,
    },
    sharedProgressPercent: {
      type: Number,
      default: null,
      min: 0,
      max: 100,
    },
    sharedUnit: {
      type: String,
      default: null,
    },
    sharedPosition: {
      type: Number,
      default: null,
    },
    joinedAt: {
      type: Date,
      default: Date.now,
    },
    progressUpdatedAt: {
      type: Date,
      default: null,
    },
  },
  { _id: false },
);

const buddyNoteSchema = new mongoose.Schema(
  {
    authorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    body: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 2000,
    },
    chapterNumber: {
      type: Number,
      min: 0,
      max: 10000,
      default: 0,
    },
  },
  { timestamps: true },
);

const buddyReadSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 140,
    },
    creatorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    bookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Book',
      required: true,
      index: true,
    },
    targetFinishDate: {
      type: Date,
      default: null,
    },
    status: {
      type: String,
      enum: ['active', 'completed', 'archived'],
      default: 'active',
      index: true,
    },
    participants: {
      type: [buddyParticipantSchema],
      default: [],
    },
    notes: {
      type: [buddyNoteSchema],
      default: [],
    },
  },
  { timestamps: true },
);

buddyReadSchema.index({ 'participants.userId': 1, status: 1 });

export const BuddyRead = mongoose.models.BuddyRead || mongoose.model('BuddyRead', buddyReadSchema);

export function sanitizeBuddyRead(doc, { viewerId = null, maxChapter = null } = {}) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const book =
    obj.bookId && typeof obj.bookId === 'object' && obj.bookId.title
      ? {
          id: String(obj.bookId._id ?? obj.bookId),
          title: obj.bookId.title,
        }
      : null;

  const mePart = viewerId
    ? (obj.participants || []).find(
        (p) => String(p.userId?._id ?? p.userId) === String(viewerId),
      )
    : null;
  const effectiveMaxChap =
    maxChapter !== null && maxChapter !== undefined
      ? Number(maxChapter)
      : Number(mePart?.spoilerChapter ?? 0);

  return {
    id: String(obj._id ?? obj.id),
    title: obj.title,
    creatorId: String(obj.creatorId?._id ?? obj.creatorId),
    bookId: String(obj.bookId?._id ?? obj.bookId),
    book,
    targetFinishDate: obj.targetFinishDate ? new Date(obj.targetFinishDate).toISOString() : null,
    status: obj.status,
    participants: (obj.participants || []).map((p) => {
      const uid = String(p.userId?._id ?? p.userId);
      const isSelf = Boolean(viewerId && uid === String(viewerId));
      const optedIn = Boolean(p.shareProgress);
      const username =
        p.userId && typeof p.userId === 'object' && p.userId.username ? p.userId.username : null;

      return {
        userId: uid,
        username,
        status: p.status,
        shareProgress: optedIn,
        spoilerChapter: isSelf ? Number(p.spoilerChapter ?? 0) : null,
        // Never leak reading progress unless participant explicitly opted in (or self)
        sharedProgressPercent: optedIn ? (p.sharedProgressPercent ?? 0) : null,
        sharedUnit: optedIn ? (p.sharedUnit ?? null) : null,
        sharedPosition: optedIn ? (p.sharedPosition ?? null) : null,
        progressUpdatedAt:
          optedIn && p.progressUpdatedAt ? new Date(p.progressUpdatedAt).toISOString() : null,
      };
    }),
    notes: (obj.notes || []).map((n) => {
      const aid = String(n.authorId?._id ?? n.authorId);
      const chap = Number(n.chapterNumber ?? 0);
      const isAuthor = Boolean(viewerId && aid === String(viewerId));
      const spoilerLocked = chap > 0 && !isAuthor && effectiveMaxChap < chap;
      return {
        id: String(n._id ?? n.id),
        authorId: aid,
        authorUsername:
          n.authorId && typeof n.authorId === 'object' && n.authorId.username
            ? n.authorId.username
            : null,
        chapterNumber: chap,
        spoilerLocked,
        body: spoilerLocked ? null : n.body,
        createdAt: n.createdAt ? new Date(n.createdAt).toISOString() : null,
      };
    }),
    createdAt: obj.createdAt ? new Date(obj.createdAt).toISOString() : null,
  };
}
