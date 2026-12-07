import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { connectDatabase, disconnectDatabase } from '../../config/db.js';
import { env as defaultEnv } from '../../config/env.js';
import { Author } from '../catalogue/author.model.js';
import { Book } from '../catalogue/book.model.js';
import { BookEdition } from '../catalogue/bookEdition.model.js';
import { ReadingGoal } from '../goals/goal.model.js';
import { Shelf } from '../shelves/shelf.model.js';
import { ShelfItem } from '../shelves/shelfItem.model.js';
import { UserBook } from '../shelves/userBook.model.js';
import { Post } from '../social/post.model.js';
import { User, sanitizeUser } from '../users/user.model.js';

const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD || 'DemoReader123!';

const DEMO_BOOKS = [
  {
    title: 'The Cozy Corner Chronicles',
    author: 'A. K. Nair',
    genres: ['Fiction', 'Cozy'],
    language: 'English',
    pageCount: 280,
    isbn13: '9780140449136',
  },
  {
    title: 'Balyakalasakhi Study Edition',
    author: 'Vaikom Muhammad Basheer',
    genres: ['Classics', 'Literary Fiction'],
    language: 'Malayalam',
    pageCount: 164,
    isbn13: '9780143105985',
  },
];

async function upsertDemoUser({ email, username, passwordHash, genres }) {
  const normalizedEmail = email.trim().toLowerCase();
  const usernameNormalized = username.trim().toLowerCase();

  let user = await User.findOne({
    $or: [{ email: normalizedEmail }, { usernameNormalized }],
  });

  if (!user) {
    user = await User.create({
      email: normalizedEmail,
      username,
      usernameNormalized,
      passwordHash,
      role: 'user',
      isEmailVerified: true,
      onboarding: { status: 'completed', completedAt: new Date() },
      preferences: {
        languages: ['English', 'Malayalam'],
        genres,
        timezone: 'UTC',
        dailyMinutesGoal: 25,
        yearlyBooksGoal: 24,
        privacy: {
          profileVisibility: 'public',
          showReadingActivity: true,
        },
        appearance: { theme: 'light', reducedMotion: 'system' },
      },
    });
  }

  return user;
}

/**
 * Deterministic demo dataset seeder restricted strictly to dev/test environments.
 * Never runs in production.
 * @param {{ envConfig?: typeof defaultEnv }} [options]
 */
export async function seedDemoDataset({ envConfig = defaultEnv } = {}) {
  const activeNodeEnv = envConfig?.NODE_ENV || process.env.NODE_ENV || 'development';
  if (activeNodeEnv === 'production') {
    throw new Error(
      'DEMO_SEED_FORBIDDEN_IN_PRODUCTION: Demo dataset seeding is strictly prohibited in production.',
    );
  }

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);

  const [readerOne, readerTwo] = await Promise.all([
    upsertDemoUser({
      email: 'demo_reader_1@readora.local',
      username: 'demo_reader_1',
      passwordHash,
      genres: ['Fiction', 'Classics'],
    }),
    upsertDemoUser({
      email: 'demo_reader_2@readora.local',
      username: 'demo_reader_2',
      passwordHash,
      genres: ['Cozy', 'Literary Fiction'],
    }),
  ]);

  const seededBooks = [];
  for (const spec of DEMO_BOOKS) {
    const authorNorm = spec.author.trim().toLowerCase();
    let author = await Author.findOne({ nameNormalized: authorNorm });
    if (!author) {
      author = await Author.create({
        name: spec.author,
        nameNormalized: authorNorm,
        country: 'India',
        nationalityVerified: true,
      });
    }

    const titleNorm = spec.title.trim().toLowerCase();
    let book = await Book.findOne({ titleNormalized: titleNorm });
    if (!book) {
      book = await Book.create({
        title: spec.title,
        titleNormalized: titleNorm,
        authors: [author._id],
        genres: spec.genres,
        language: spec.language,
        reviewStatus: 'approved',
        createdBy: readerOne._id,
      });
    }

    let edition = await BookEdition.findOne({ bookId: book._id });
    if (!edition) {
      edition = await BookEdition.create({
        bookId: book._id,
        title: spec.title,
        isbn13: spec.isbn13,
        normalizedIsbn: spec.isbn13,
        format: 'paperback',
        pageCount: spec.pageCount,
        language: spec.language,
        createdBy: readerOne._id,
      });
    }

    seededBooks.push({ book, edition });
  }

  const primary = seededBooks[0];
  let userBook = await UserBook.findOne({
    userId: readerOne._id,
    bookId: primary.book._id,
  });
  if (!userBook) {
    userBook = await UserBook.create({
      userId: readerOne._id,
      bookId: primary.book._id,
      selectedEditionId: primary.edition._id,
      status: 'reading',
      tags: ['demo', 'cozy'],
    });
  }

  let shelf = await Shelf.findOne({ userId: readerOne._id, nameNormalized: 'demo favorites' });
  if (!shelf) {
    shelf = await Shelf.create({
      userId: readerOne._id,
      name: 'Demo Favorites',
      nameNormalized: 'demo favorites',
      visibility: 'public',
    });
  }

  await ShelfItem.updateOne(
    { shelfId: shelf._id, userBookId: userBook._id },
    {
      $setOnInsert: {
        userId: readerOne._id,
        shelfId: shelf._id,
        userBookId: userBook._id,
        position: 0,
      },
    },
    { upsert: true },
  );

  await ReadingGoal.updateOne(
    { userId: readerOne._id, onboardingDefaultKey: 'demo_daily_minutes' },
    {
      $setOnInsert: {
        userId: readerOne._id,
        title: 'Demo Daily Reading Goal',
        metric: 'minutes',
        period: 'daily',
        target: 25,
        timezone: 'UTC',
        status: 'active',
        isOnboardingDefault: true,
        onboardingDefaultKey: 'demo_daily_minutes',
      },
    },
    { upsert: true },
  );

  await Post.updateOne(
    { authorId: readerOne._id, activityKey: 'demo:welcome-post-v1' },
    {
      $setOnInsert: {
        authorId: readerOne._id,
        type: 'text',
        audience: 'public',
        bookId: primary.book._id,
        text: 'Enjoying quiet evening chapters in Readora Demo Corner.',
        activityKey: 'demo:welcome-post-v1',
      },
    },
    { upsert: true },
  );

  return {
    users: [sanitizeUser(readerOne), sanitizeUser(readerTwo)],
    booksCount: seededBooks.length,
    shelfId: String(shelf._id),
  };
}

const isCli =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  process.argv[1].endsWith('seedDemo.js');

if (isCli) {
  connectDatabase(defaultEnv.activeMongoUri)
    .then(() => seedDemoDataset({ envConfig: defaultEnv }))
    .then((summary) => {
      process.stdout.write(
        `Demo dataset seeded cleanly for ${summary.users.length} readers (${summary.booksCount} books).\n`,
      );
    })
    .catch((err) => {
      console.error('Demo seed failed:', err?.message || err);
      process.exitCode = 1;
    })
    .finally(() => disconnectDatabase());
}
