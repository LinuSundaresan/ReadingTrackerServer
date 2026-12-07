import mongoose from 'mongoose';

export const PARTICIPANT_STATUSES = ['joined', 'completed', 'left', 'cancelled'];

const eventParticipantSchema = new mongoose.Schema(
  {
    eventId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ReadingEvent',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: PARTICIPANT_STATUSES,
      default: 'joined',
      index: true,
    },
    joinedAt: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
    leftAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    ruleSnapshot: {
      title: { type: String, required: true },
      category: { type: String, required: true },
      timezone: { type: String, required: true },
      startsAt: { type: Date, required: true },
      endsAt: { type: Date, required: true },
      countPreJoinActivity: { type: Boolean, default: false },
      criterionType: { type: String, required: true },
      targetValue: { type: Number, required: true },
      languageFilter: { type: String, default: null },
      genreFilters: { type: [String], default: [] },
      bingoSquares: { type: [mongoose.Schema.Types.Mixed], default: [] },
      reward: {
        xpAmount: { type: Number, default: 0 },
        coinAmount: { type: Number, default: 0 },
        certificateTitle: { type: String, default: null },
      },
    },
    progressValue: {
      type: Number,
      default: 0,
      min: 0,
    },
    progressPercent: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    bingoCompletedKeys: {
      type: [String],
      default: [],
    },
    qualifyingSessionsCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    leaderboardOptIn: {
      type: Boolean,
      default: false,
    },
    reminderSettings: {
      enabled: { type: Boolean, default: true },
      notifyBeforeEndHours: { type: Number, default: 12, min: 1, max: 168 },
    },
    rewardClaimed: {
      type: Boolean,
      default: false,
    },
    rewardEventKey: {
      type: String,
      default: null,
      trim: true,
    },
    certificate: {
      certificateCode: { type: String, default: null },
      title: { type: String, default: null },
      issuedAt: { type: Date, default: null },
      completedValue: { type: Number, default: null },
      criterionType: { type: String, default: null },
    },
  },
  { timestamps: true },
);

eventParticipantSchema.index({ eventId: 1, userId: 1 }, { unique: true });

export function sanitizeParticipant(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const snap = src.ruleSnapshot || {};
  return {
    id: String(src._id ?? src.id),
    eventId: String(src.eventId?._id ?? src.eventId),
    userId: String(src.userId?._id ?? src.userId),
    status: src.status,
    joinedAt: src.joinedAt ? new Date(src.joinedAt).toISOString() : null,
    leftAt: src.leftAt ? new Date(src.leftAt).toISOString() : null,
    completedAt: src.completedAt ? new Date(src.completedAt).toISOString() : null,
    ruleSnapshot: {
      title: snap.title,
      category: snap.category,
      timezone: snap.timezone,
      startsAt: snap.startsAt ? new Date(snap.startsAt).toISOString() : null,
      endsAt: snap.endsAt ? new Date(snap.endsAt).toISOString() : null,
      countPreJoinActivity: Boolean(snap.countPreJoinActivity),
      criterionType: snap.criterionType,
      targetValue: Number(snap.targetValue || 1),
      languageFilter: snap.languageFilter ?? null,
      genreFilters: Array.isArray(snap.genreFilters) ? [...snap.genreFilters] : [],
      bingoSquares: Array.isArray(snap.bingoSquares) ? [...snap.bingoSquares] : [],
      reward: {
        xpAmount: Number(snap.reward?.xpAmount ?? 0),
        coinAmount: Number(snap.reward?.coinAmount ?? 0),
        certificateTitle: snap.reward?.certificateTitle ?? null,
      },
    },
    progressValue: Number(src.progressValue || 0),
    progressPercent: Number(src.progressPercent || 0),
    bingoCompletedKeys: Array.isArray(src.bingoCompletedKeys) ? [...src.bingoCompletedKeys] : [],
    qualifyingSessionsCount: Number(src.qualifyingSessionsCount || 0),
    leaderboardOptIn: Boolean(src.leaderboardOptIn),
    reminderSettings: {
      enabled: Boolean(src.reminderSettings?.enabled ?? true),
      notifyBeforeEndHours: Number(src.reminderSettings?.notifyBeforeEndHours ?? 12),
    },
    rewardClaimed: Boolean(src.rewardClaimed),
    certificate: src.certificate?.certificateCode
      ? {
          certificateCode: src.certificate.certificateCode,
          title: src.certificate.title,
          issuedAt: src.certificate.issuedAt
            ? new Date(src.certificate.issuedAt).toISOString()
            : null,
          completedValue: Number(src.certificate.completedValue || 0),
          criterionType: src.certificate.criterionType,
        }
      : null,
  };
}

export const EventParticipant =
  mongoose.models.EventParticipant || mongoose.model('EventParticipant', eventParticipantSchema);
