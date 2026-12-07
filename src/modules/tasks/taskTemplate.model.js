import mongoose from 'mongoose';

export const TASK_CRITERION_TYPES = [
  'minutes',
  'pages',
  'sessions',
  'finished_books',
  'genres_explored',
  'notes',
];
export const TASK_PERIODS = ['daily', 'weekly', 'monthly'];
export const TASK_DIFFICULTIES = ['easy', 'standard', 'intense'];

const taskTemplateSchema = new mongoose.Schema(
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
    criterionType: {
      type: String,
      enum: TASK_CRITERION_TYPES,
      required: true,
    },
    period: {
      type: String,
      enum: TASK_PERIODS,
      required: true,
      index: true,
    },
    difficultyTargets: {
      easy: { type: Number, required: true, min: 1 },
      standard: { type: Number, required: true, min: 1 },
      intense: { type: Number, required: true, min: 1 },
    },
    rewardXp: {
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
    version: {
      type: Number,
      default: 1,
      min: 1,
    },
  },
  { timestamps: true },
);

export const TaskTemplate =
  mongoose.models.TaskTemplate || mongoose.model('TaskTemplate', taskTemplateSchema);

export const DEFAULT_TASK_TEMPLATES = [
  {
    key: 'daily_reading_minutes',
    title: 'Daily Reading Habit',
    description: 'Spend focused reading minutes in your local day.',
    criterionType: 'minutes',
    period: 'daily',
    difficultyTargets: { easy: 10, standard: 15, intense: 30 },
    rewardXp: 20,
    active: true,
    version: 1,
  },
  {
    key: 'daily_journal_note',
    title: 'Daily Reading Note',
    description: 'Capture at least one reading note or reflection today.',
    criterionType: 'notes',
    period: 'daily',
    difficultyTargets: { easy: 1, standard: 1, intense: 2 },
    rewardXp: 15,
    active: true,
    version: 1,
  },
  {
    key: 'weekly_pages_sprint',
    title: 'Weekly Page Milestone',
    description: 'Turn pages steadily across print or digital books this week.',
    criterionType: 'pages',
    period: 'weekly',
    difficultyTargets: { easy: 50, standard: 100, intense: 200 },
    rewardXp: 60,
    active: true,
    version: 1,
  },
  {
    key: 'weekly_sessions_habit',
    title: 'Weekly Session Rhythm',
    description: 'Complete separate reading sessions during this week.',
    criterionType: 'sessions',
    period: 'weekly',
    difficultyTargets: { easy: 3, standard: 5, intense: 7 },
    rewardXp: 50,
    active: true,
    version: 1,
  },
  {
    key: 'monthly_explore_genre',
    title: 'Explore a New Genre',
    description: 'Read a book from a genre you have not read before this month.',
    criterionType: 'genres_explored',
    period: 'monthly',
    difficultyTargets: { easy: 1, standard: 1, intense: 2 },
    rewardXp: 100,
    active: true,
    version: 1,
  },
  {
    key: 'monthly_finish_books',
    title: 'Monthly Book Completion',
    description: 'Complete full reading cycles before the end of the month.',
    criterionType: 'finished_books',
    period: 'monthly',
    difficultyTargets: { easy: 1, standard: 2, intense: 4 },
    rewardXp: 120,
    active: true,
    version: 1,
  },
];

export function sanitizeTaskTemplate(doc) {
  if (!doc) return null;
  const src = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(src._id ?? src.id),
    key: src.key,
    title: src.title,
    description: src.description,
    criterionType: src.criterionType,
    period: src.period,
    difficultyTargets: {
      easy: src.difficultyTargets?.easy ?? 1,
      standard: src.difficultyTargets?.standard ?? 1,
      intense: src.difficultyTargets?.intense ?? 1,
    },
    rewardXp: src.rewardXp ?? 0,
    active: Boolean(src.active),
    version: src.version ?? 1,
  };
}
