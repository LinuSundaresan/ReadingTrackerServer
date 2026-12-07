import mongoose from 'mongoose';

export const ACHIEVEMENT_METRIC_TYPES = [
  'completed_books',
  'longest_streak',
  'reading_hours',
  'distinct_genres',
  'owned_copies',
  'notes_written',
];

export const ACHIEVEMENT_CATEGORIES = ['reading', 'streaks', 'exploration', 'collection', 'journal'];
export const ACHIEVEMENT_TIERS = ['bronze', 'silver', 'gold', 'platinum'];

const achievementSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      maxlength: 80,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 140,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 400,
    },
    category: {
      type: String,
      enum: ACHIEVEMENT_CATEGORIES,
      required: true,
    },
    tier: {
      type: String,
      enum: ACHIEVEMENT_TIERS,
      default: 'bronze',
    },
    iconKey: {
      type: String,
      default: 'award',
    },
    metricType: {
      type: String,
      enum: ACHIEVEMENT_METRIC_TYPES,
      required: true,
    },
    threshold: {
      type: Number,
      required: true,
      min: 1,
    },
    xpReward: {
      type: Number,
      required: true,
      min: 0,
      max: 5000,
    },
    active: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  { timestamps: true },
);

export const Achievement =
  mongoose.models.Achievement || mongoose.model('Achievement', achievementSchema);

export const DEFAULT_ACHIEVEMENTS = [
  {
    key: 'first_book',
    title: 'First Book Finished',
    description: 'Complete your very first reading cycle from start to finish.',
    category: 'reading',
    tier: 'bronze',
    iconKey: 'book',
    metricType: 'completed_books',
    threshold: 1,
    xpReward: 100,
    active: true,
  },
  {
    key: 'first_note',
    title: 'First Reading Note',
    description: 'Capture a personal note or reflection in your reading journal.',
    category: 'journal',
    tier: 'bronze',
    iconKey: 'feather',
    metricType: 'notes_written',
    threshold: 1,
    xpReward: 50,
    active: true,
  },
  {
    key: 'hours_10',
    title: '10 Reading Hours',
    description: 'Log at least 10 cumulative hours of verified reading time.',
    category: 'reading',
    tier: 'bronze',
    iconKey: 'clock',
    metricType: 'reading_hours',
    threshold: 10,
    xpReward: 150,
    active: true,
  },
  {
    key: 'streak_7_days',
    title: '7-Day Reading Streak',
    description: 'Reach a 7-day consecutive qualifying reading streak.',
    category: 'streaks',
    tier: 'silver',
    iconKey: 'flame',
    metricType: 'longest_streak',
    threshold: 7,
    xpReward: 150,
    active: true,
  },
  {
    key: 'genres_5',
    title: 'Five Genres Explored',
    description: 'Read or complete books spanning at least 5 distinct genres.',
    category: 'exploration',
    tier: 'silver',
    iconKey: 'compass',
    metricType: 'distinct_genres',
    threshold: 5,
    xpReward: 250,
    active: true,
  },
  {
    key: 'books_25',
    title: '25 Books Completed',
    description: 'Finish 25 complete reading cycles across your library.',
    category: 'reading',
    tier: 'gold',
    iconKey: 'award',
    metricType: 'completed_books',
    threshold: 25,
    xpReward: 500,
    active: true,
  },
  {
    key: 'owned_50',
    title: '50 Owned Copies',
    description: 'Catalog at least 50 owned physical copies in your collection.',
    category: 'collection',
    tier: 'gold',
    iconKey: 'library',
    metricType: 'owned_copies',
    threshold: 50,
    xpReward: 300,
    active: true,
  },
  {
    key: 'hours_100',
    title: '100 Reading Hours',
    description: 'Accumulate 100 hours of verified reading sessions.',
    category: 'reading',
    tier: 'platinum',
    iconKey: 'trophy',
    metricType: 'reading_hours',
    threshold: 100,
    xpReward: 600,
    active: true,
  },
];

export function sanitizeAchievement(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    key: src.key,
    title: src.title,
    description: src.description,
    category: src.category,
    tier: src.tier,
    iconKey: src.iconKey,
    metricType: src.metricType,
    threshold: src.threshold,
    xpReward: src.xpReward,
    active: Boolean(src.active),
  };
}
