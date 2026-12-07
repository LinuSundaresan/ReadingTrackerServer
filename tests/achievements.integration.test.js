import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import {
  CYCLE_COMPLETION_XP,
  DAILY_SESSION_XP_CAP,
  SINGLE_SESSION_XP_CAP,
  syncAchievementsAndXpForUser,
} from '../src/modules/achievements/achievementsConsumer.service.js';
import { Achievement } from '../src/modules/achievements/achievement.model.js';
import { computeLevelProgress } from '../src/modules/achievements/levelUtils.js';
import { UserAchievement } from '../src/modules/achievements/userAchievement.model.js';
import { XpTransaction } from '../src/modules/achievements/xpTransaction.model.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { Author } from '../src/modules/catalogue/author.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookEdition } from '../src/modules/catalogue/bookEdition.model.js';
import { Note } from '../src/modules/journal/note.model.js';
import { LibraryItem } from '../src/modules/physicalLibrary/libraryItem.model.js';
import { ReadingCycle } from '../src/modules/reading/readingCycle.model.js';
import { ReadingOutboxEvent } from '../src/modules/reading/readingOutbox.model.js';
import { ReadingSession } from '../src/modules/reading/readingSession.model.js';
import { formatLocalCalendarDate } from '../src/modules/reading/sessionTime.js';
import { UserBook } from '../src/modules/shelves/userBook.model.js';
import { ProcessedOutboxEvent } from '../src/modules/stats/processedOutboxEvent.model.js';
import { DailyReadingStat } from '../src/modules/stats/readingStat.model.js';
import { rebuildDailyStatsForUser } from '../src/modules/stats/statsConsumer.service.js';
import { shiftIsoDate } from '../src/modules/stats/streakUtils.js';
import { TaskTemplate } from '../src/modules/tasks/taskTemplate.model.js';
import { UserTask } from '../src/modules/tasks/userTask.model.js';
import { User } from '../src/modules/users/user.model.js';

const testEnv = parseEnv({
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: 'http://localhost:5173',
  RATE_LIMIT_WINDOW_MS: '60000',
  RATE_LIMIT_MAX: '500',
  JWT_ACCESS_SECRET: 'test-suite-jwt-access-secret-key-32-chars',
});

const app = createApp({ envConfig: testEnv });

async function cleanupCollections() {
  await Promise.all([
    User.deleteMany({}),
    RefreshSession.deleteMany({}),
    Author.deleteMany({}),
    Book.deleteMany({}),
    BookEdition.deleteMany({}),
    UserBook.deleteMany({}),
    LibraryItem.deleteMany({}),
    Note.deleteMany({}),
    ReadingCycle.deleteMany({}),
    ReadingSession.deleteMany({}),
    ReadingOutboxEvent.deleteMany({}),
    DailyReadingStat.deleteMany({}),
    ProcessedOutboxEvent.deleteMany({}),
    TaskTemplate.deleteMany({}),
    UserTask.deleteMany({}),
    Achievement.deleteMany({}),
    UserAchievement.deleteMany({}),
    XpTransaction.deleteMany({}),
  ]);
}

describe('Step 16 XP ledger, levels (0/500/1500/3000/6000/10000), canonical milestones & compensating transactions (real test MongoDB)', () => {
  beforeAll(async () => {
    await connectDatabase(testEnv.activeMongoUri);
  });

  beforeEach(async () => {
    await cleanupCollections();
  });

  afterAll(async () => {
    await cleanupCollections();
    await disconnectDatabase();
  });

  it('computes exact level curve 0/500/1500/3000/6000/10000 and prevents duplicate concurrent awards', async () => {
    expect(computeLevelProgress(0).level).toBe(1);
    expect(computeLevelProgress(499).level).toBe(1);
    expect(computeLevelProgress(500).level).toBe(2);
    expect(computeLevelProgress(1500).level).toBe(3);
    expect(computeLevelProgress(3000).level).toBe(4);
    expect(computeLevelProgress(6000).level).toBe(5);
    expect(computeLevelProgress(10000).level).toBe(6);
    expect(computeLevelProgress(10000).isMaxLevel).toBe(true);

    const [regA, regB] = await Promise.all([
      request(app).post('/api/v1/auth/register').send({
        email: 'xp_user_a@example.com',
        username: 'xp_user_a',
        password: 'ReaderPassword123!',
      }),
      request(app).post('/api/v1/auth/register').send({
        email: 'xp_user_b@example.com',
        username: 'xp_user_b',
        password: 'ReaderPassword123!',
      }),
    ]);
    const tokenA = regA.body.data.accessToken;
    const tokenB = regB.body.data.accessToken;
    const userIdA = regA.body.data.user.id;

    // Seed book + cycle + 20-min reading session + finish book + note
    const bookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'First Milestone Book',
        authors: ['Author One'],
        genres: ['Fiction'],
        language: 'English',
        format: 'paperback',
        pageCount: 200,
      });
    const bookId = bookRes.body.data.book.id;

    const addRes = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ bookId, status: 'reading' });
    const ubId = addRes.body.data.userBook.id;

    const cycleRes = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ userBookId: ubId, unit: 'page', total: 200 });
    const cycleId = cycleRes.body.data.cycle.id;

    const endedAt = new Date(Date.now() - 60 * 1000);
    const startedAt = new Date(endedAt.getTime() - 20 * 60 * 1000);
    const sessRes = await request(app)
      .post('/api/v1/reading/sessions/manual')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        cycleId,
        startedAt: startedAt.toISOString(),
        endedAt: endedAt.toISOString(),
        endPosition: 200,
      });
    expect(sessRes.status).toBe(201);

    await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ userBookId: ubId, noteType: 'note', content: 'Memorable opening chapter.' })
      .expect(201);

    await request(app)
      .post(`/api/v1/reading/cycles/${cycleId}/finish`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ completionNote: 'Done' })
      .expect(200);

    // Concurrent calls to /achievements/me, /me/level, /xp/history, and consumer retry must award strictly ONCE
    const [r1, r2, r3, r4] = await Promise.all([
      request(app).get('/api/v1/achievements/me').set('Authorization', `Bearer ${tokenA}`),
      request(app).get('/api/v1/me/level').set('Authorization', `Bearer ${tokenA}`),
      request(app).get('/api/v1/xp/history').set('Authorization', `Bearer ${tokenA}`),
      syncAchievementsAndXpForUser(userIdA),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(200);
    expect(r4).toBeTruthy();

    // Expected XP: 20 (session) + 50 (cycle) + 100 (first_book) + 50 (first_note) = 220 XP
    const xpTxns = await XpTransaction.find({ userId: userIdA });
    const uniqueRewardKeys = new Set(xpTxns.map((t) => t.rewardEventKey));
    expect(uniqueRewardKeys.size).toBe(xpTxns.length);

    const netXpA = xpTxns.reduce((sum, t) => sum + t.amount, 0);
    // Task daily_reading_minutes (+20) and daily_journal_note (+15) aren't assigned unless /tasks/today created them; none created -> 220 XP
    expect(netXpA).toBe(20 + CYCLE_COMPLETION_XP + 100 + 50);

    const levelRes = await request(app)
      .get('/api/v1/me/level')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(levelRes.body.data.totalXp).toBe(netXpA);
    expect(levelRes.body.data.level).toBe(1);

    // User B stays completely isolated at 0 XP & 0 unlocked
    const userBAch = await request(app)
      .get('/api/v1/achievements/me')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(userBAch.status).toBe(200);
    expect(userBAch.body.data.level.totalXp).toBe(0);
    expect(userBAch.body.data.unlockedCount).toBe(0);
  });

  it('unlocks canonical milestones (7-day streak, 25 books, 100 hours, 5 genres, 50 owned copies), enforces repeated caps, and appends compensating transactions on retroactive corrections', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'milestones_canonical@example.com',
      username: 'milestone_collector',
      password: 'ReaderPassword123!',
    });
    const token = reg.body.data.accessToken;
    const userId = reg.body.data.user.id;

    // Seed 5 distinct genres across books + editions + 25 completed cycles + 50 owned copies + 7-day streak + 100+ hours
    const author = await Author.create({ name: 'Fixture Author', nameNormalized: 'fixture author' });
    const genreList = ['Fantasy', 'Mystery', 'Poetry', 'History', 'Science'];
    const books = await Book.insertMany(
      genreList.map((g, idx) => ({
        title: `Canonical Book ${idx + 1}`,
        titleNormalized: `canonical book ${idx + 1}`,
        authors: [author._id],
        genres: [g],
        languages: ['English'],
        reviewStatus: 'approved',
      })),
    );
    const edition = await BookEdition.create({
      bookId: books[0]._id,
      title: books[0].title,
      format: 'paperback',
      language: 'English',
      pageCount: 300,
    });
    const userBook = await UserBook.create({
      userId,
      bookId: books[0]._id,
      selectedEditionId: edition._id,
      status: 'completed',
    });

    // 50 owned copies for owned_50
    await LibraryItem.insertMany(
      Array.from({ length: 50 }, (_, idx) => ({
        ownerId: userId,
        editionId: edition._id,
        bookId: books[0]._id,
        ownershipType: 'owned',
        copyLabel: `Copy #${idx + 1}`,
      })),
    );

    // 25 completed cycles across the 5 genre books (spread 5 per book; note unique active index is only for isActive: true)
    const now = new Date();
    await ReadingCycle.insertMany(
      Array.from({ length: 25 }, (_, idx) => {
        const b = books[idx % books.length];
        return {
          userId,
          userBookId: userBook._id,
          bookId: b._id,
          editionId: edition._id,
          editionSnapshot: { title: b.title, format: 'paperback', pageCount: 300 },
          cycleNumber: idx + 1,
          status: 'completed',
          isActive: false,
          unit: 'page',
          currentPosition: 300,
          total: 300,
          startedAt: new Date(now.getTime() - (idx + 2) * 86400000),
          endedAt: new Date(now.getTime() - idx * 86400000),
        };
      }),
    );

    // Log sessions across 7 consecutive local days totaling > 100 hours, PLUS test daily session cap on today
    const todayIso = formatLocalCalendarDate(now, 'UTC');
    const sessionsToInsert = [];
    for (let d = 0; d < 7; d += 1) {
      const dayIso = shiftIsoDate(todayIso, -d);
      const dayStart = new Date(`${dayIso}T08:00:00.000Z`);
      // 15 hours (54000s) each day -> 105 total reading hours across 7 days; on a single day 3x5h test or single 54000s session
      const sessSecs = 54000;
      sessionsToInsert.push({
        _id: new mongoose.Types.ObjectId(),
        userId,
        cycleId: new mongoose.Types.ObjectId(),
        userBookId: userBook._id,
        bookId: books[d % books.length]._id,
        editionId: edition._id,
        status: 'completed',
        isOpen: false,
        startedAt: dayStart,
        endedAt: new Date(dayStart.getTime() + sessSecs * 1000),
        accumulatedActiveSeconds: sessSecs,
        activeSeconds: sessSecs,
        timezone: 'UTC',
        dailyBuckets: [{ date: dayIso, seconds: sessSecs, timezone: 'UTC' }],
        progressUnit: 'page',
        progressDelta: 20,
        progressAttributedDate: dayIso,
      });
    }
    // Add extra sessions on todayIso to explicitly hit DAILY_SESSION_XP_CAP (180 XP/day)
    const extraSessionId = new mongoose.Types.ObjectId();
    sessionsToInsert.push(
      {
        _id: new mongoose.Types.ObjectId(),
        userId,
        cycleId: new mongoose.Types.ObjectId(),
        userBookId: userBook._id,
        bookId: books[0]._id,
        editionId: edition._id,
        status: 'completed',
        isOpen: false,
        startedAt: new Date(`${todayIso}T01:00:00.000Z`),
        endedAt: new Date(`${todayIso}T03:00:00.000Z`),
        accumulatedActiveSeconds: 7200, // 120 min -> capped at 90 XP
        activeSeconds: 7200,
        timezone: 'UTC',
        dailyBuckets: [{ date: todayIso, seconds: 7200, timezone: 'UTC' }],
        progressAttributedDate: todayIso,
      },
      {
        _id: extraSessionId,
        userId,
        cycleId: new mongoose.Types.ObjectId(),
        userBookId: userBook._id,
        bookId: books[0]._id,
        editionId: edition._id,
        status: 'completed',
        isOpen: false,
        startedAt: new Date(`${todayIso}T04:00:00.000Z`),
        endedAt: new Date(`${todayIso}T05:00:00.000Z`),
        accumulatedActiveSeconds: 3600, // 60 min -> capped at 0 because today already used 90 + 90 = 180!
        activeSeconds: 3600,
        timezone: 'UTC',
        dailyBuckets: [{ date: todayIso, seconds: 3600, timezone: 'UTC' }],
        progressAttributedDate: todayIso,
      },
    );

    await ReadingSession.insertMany(sessionsToInsert);
    await rebuildDailyStatsForUser(userId);

    const achRes = await request(app)
      .get('/api/v1/achievements/me')
      .set('Authorization', `Bearer ${token}`);
    expect(achRes.status).toBe(200);

    const achData = achRes.body.data;
    const unlockedKeys = new Set(
      achData.achievements.filter((a) => a.unlocked).map((a) => a.key),
    );
    expect(unlockedKeys.has('first_book')).toBe(true);
    expect(unlockedKeys.has('streak_7_days')).toBe(true);
    expect(unlockedKeys.has('books_25')).toBe(true);
    expect(unlockedKeys.has('hours_100')).toBe(true);
    expect(unlockedKeys.has('genres_5')).toBe(true);
    expect(unlockedKeys.has('owned_50')).toBe(true);

    // Check daily session XP cap honored strictly
    const todaySessionTxns = await XpTransaction.find({
      userId,
      entryType: 'session',
      localDate: todayIso,
    });
    const todayTotalSessionXp = todaySessionTxns.reduce((s, t) => s + t.amount, 0);
    expect(todayTotalSessionXp).toBeLessThanOrEqual(DAILY_SESSION_XP_CAP);
    expect(todaySessionTxns.every((t) => t.amount <= SINGLE_SESSION_XP_CAP)).toBe(true);

    // Retroactive stats correction: delete middle day's 15h session so 7-day streak splits (< 7) and total hours drop (< 100h)
    const day3Session = sessionsToInsert[3];
    await ReadingSession.findByIdAndUpdate(day3Session._id, {
      $set: { isDeleted: true, deletedAt: new Date() },
    });
    await rebuildDailyStatsForUser(userId);

    const afterCorrection = await request(app)
      .get('/api/v1/achievements/me')
      .set('Authorization', `Bearer ${token}`);
    expect(afterCorrection.status).toBe(200);

    // 7-day streak & 100 hours badges dropped (revoked) cleanly, AND compensating ledger entries exist!
    const streakBadge = afterCorrection.body.data.achievements.find((a) => a.key === 'streak_7_days');
    expect(streakBadge.unlocked).toBe(false);
    expect(streakBadge.status).toBe('revoked');
    expect(streakBadge.revocationReason).toBeTruthy();

    const xpHistRes = await request(app)
      .get('/api/v1/xp/history?entryType=compensation')
      .set('Authorization', `Bearer ${token}`);
    expect(xpHistRes.status).toBe(200);
    expect(xpHistRes.body.data.transactions.length).toBeGreaterThanOrEqual(1);
    expect(xpHistRes.body.data.transactions.some((t) => t.amount < 0 && Boolean(t.reason))).toBe(true);

    // Level & net XP remain consistent between /me/level and /xp/history
    const lvlRes = await request(app)
      .get('/api/v1/me/level')
      .set('Authorization', `Bearer ${token}`);
    expect(lvlRes.body.data.totalXp).toBe(xpHistRes.body.data.summary.totalXp);
    expect(lvlRes.body.data.level).toBe(xpHistRes.body.data.summary.level.level);
  });
});
