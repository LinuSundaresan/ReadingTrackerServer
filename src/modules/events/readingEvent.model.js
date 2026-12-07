import mongoose from 'mongoose';

export const EVENT_CATEGORIES = [
  'weekend_readathon',
  'thirty_day_challenge',
  'malayalam_literature_month',
  'book_bingo',
  'genre_explorer',
  'custom',
];

export const EVENT_VISIBILITIES = ['public', 'followers', 'private'];
export const EVENT_STATUSES = ['scheduled', 'active', 'completed', 'cancelled'];
export const EVENT_CRITERION_TYPES = [
  'minutes',
  'pages',
  'sessions',
  'finished_books',
  'languages_books',
  'genres_explored',
  'bingo_lines',
];

export const BINGO_SQUARE_RULE_TYPES = [
  'finished_book',
  'language',
  'genre',
  'minutes_session',
  'pages_session',
];

const bingoSquareSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, trim: true, maxlength: 40 },
    label: { type: String, required: true, trim: true, maxlength: 100 },
    ruleType: {
      type: String,
      enum: BINGO_SQUARE_RULE_TYPES,
      required: true,
    },
    value: { type: String, default: '', trim: true, maxlength: 80 },
    threshold: { type: Number, default: 1, min: 1 },
  },
  { _id: false },
);

const readingEventSchema = new mongoose.Schema(
  {
    creatorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 140,
    },
    description: {
      type: String,
      default: null,
      trim: true,
      maxlength: 2000,
    },
    category: {
      type: String,
      enum: EVENT_CATEGORIES,
      default: 'custom',
      index: true,
    },
    visibility: {
      type: String,
      enum: EVENT_VISIBILITIES,
      default: 'public',
      index: true,
    },
    eligibility: {
      minLevel: { type: Number, default: 1, min: 1, max: 6 },
      requiredLanguages: { type: [String], default: [] },
      followersOnly: { type: Boolean, default: false },
    },
    timezone: {
      type: String,
      required: true,
      default: 'UTC',
      trim: true,
      maxlength: 100,
    },
    startsAt: {
      type: Date,
      required: true,
      index: true,
    },
    endsAt: {
      type: Date,
      required: true,
      index: true,
    },
    allowLateJoin: {
      type: Boolean,
      default: true,
    },
    countPreJoinActivity: {
      type: Boolean,
      default: false,
    },
    metricCriteria: {
      criterionType: {
        type: String,
        enum: EVENT_CRITERION_TYPES,
        required: true,
      },
      targetValue: {
        type: Number,
        required: true,
        min: 1,
        max: 100000,
      },
      languageFilter: {
        type: String,
        default: null,
        trim: true,
        maxlength: 60,
      },
      genreFilters: {
        type: [String],
        default: [],
      },
      bingoSquares: {
        type: [bingoSquareSchema],
        default: [],
      },
    },
    capacity: {
      type: Number,
      default: null,
      min: 1,
      max: 50000,
    },
    participantsCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    status: {
      type: String,
      enum: EVENT_STATUSES,
      default: 'scheduled',
      index: true,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    cancellationReason: {
      type: String,
      default: null,
      trim: true,
      maxlength: 400,
    },
    leaderboardEnabled: {
      type: Boolean,
      default: true,
    },
    reminderEnabled: {
      type: Boolean,
      default: true,
    },
    reward: {
      xpAmount: { type: Number, default: 50, min: 0, max: 500 },
      coinAmount: { type: Number, default: 25, min: 0, max: 250 },
      certificateTitle: { type: String, default: null, trim: true, maxlength: 140 },
    },
  },
  { timestamps: true },
);

readingEventSchema.index({ status: 1, startsAt: 1, endsAt: 1 });

export function computeEffectiveEventStatus(eventDoc, now = new Date()) {
  if (!eventDoc) return 'scheduled';
  if (eventDoc.status === 'cancelled') return 'cancelled';
  const startMs = new Date(eventDoc.startsAt).getTime();
  const endMs = new Date(eventDoc.endsAt).getTime();
  const nowMs = now.getTime();
  if (nowMs < startMs) return 'scheduled';
  if (nowMs > endMs) return 'completed';
  return 'active';
}

export function sanitizeReadingEvent(doc, { now = new Date(), myParticipation = null } = {}) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const creatorPopulated =
    typeof src.creatorId === 'object' && src.creatorId !== null && src.creatorId.username;

  return {
    id: String(src._id ?? src.id),
    creatorId: creatorPopulated ? String(src.creatorId._id) : String(src.creatorId),
    creator: creatorPopulated
      ? {
          id: String(src.creatorId._id),
          username: src.creatorId.username,
          profileVisibility: src.creatorId.preferences?.privacy?.profileVisibility || 'private',
        }
      : null,
    title: src.title,
    description: src.description ?? null,
    category: src.category || 'custom',
    visibility: src.visibility || 'public',
    eligibility: {
      minLevel: Number(src.eligibility?.minLevel ?? 1),
      requiredLanguages: Array.isArray(src.eligibility?.requiredLanguages)
        ? [...src.eligibility.requiredLanguages]
        : [],
      followersOnly: Boolean(src.eligibility?.followersOnly ?? false),
    },
    timezone: src.timezone || 'UTC',
    startsAt: src.startsAt ? new Date(src.startsAt).toISOString() : null,
    endsAt: src.endsAt ? new Date(src.endsAt).toISOString() : null,
    allowLateJoin: Boolean(src.allowLateJoin ?? true),
    countPreJoinActivity: Boolean(src.countPreJoinActivity ?? false),
    metricCriteria: {
      criterionType: src.metricCriteria?.criterionType,
      targetValue: Number(src.metricCriteria?.targetValue || 1),
      languageFilter: src.metricCriteria?.languageFilter ?? null,
      genreFilters: Array.isArray(src.metricCriteria?.genreFilters)
        ? [...src.metricCriteria.genreFilters]
        : [],
      bingoSquares: Array.isArray(src.metricCriteria?.bingoSquares)
        ? src.metricCriteria.bingoSquares.map((sq) => ({
            key: sq.key,
            label: sq.label,
            ruleType: sq.ruleType,
            value: sq.value || '',
            threshold: Number(sq.threshold || 1),
          }))
        : [],
    },
    capacity: src.capacity !== null && src.capacity !== undefined ? Number(src.capacity) : null,
    participantsCount: Number(src.participantsCount || 0),
    status: computeEffectiveEventStatus(src, now),
    cancelledAt: src.cancelledAt ? new Date(src.cancelledAt).toISOString() : null,
    cancellationReason: src.cancellationReason ?? null,
    leaderboardEnabled: Boolean(src.leaderboardEnabled ?? true),
    reminderEnabled: Boolean(src.reminderEnabled ?? true),
    reward: {
      xpAmount: Number(src.reward?.xpAmount ?? 0),
      coinAmount: Number(src.reward?.coinAmount ?? 0),
      certificateTitle: src.reward?.certificateTitle || `${src.title} Finisher`,
    },
    myParticipation,
    createdAt: src.createdAt ? new Date(src.createdAt).toISOString() : null,
    updatedAt: src.updatedAt ? new Date(src.updatedAt).toISOString() : null,
  };
}

export const ReadingEvent =
  mongoose.models.ReadingEvent || mongoose.model('ReadingEvent', readingEventSchema);
