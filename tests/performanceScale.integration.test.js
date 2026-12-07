import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { createGoogleBooksAdapter } from '../src/integrations/googleBooks.adapter.js';
import { createOpenLibraryAdapter } from '../src/integrations/openLibrary.adapter.js';
import { seedDemoDataset } from '../src/modules/admin/seedDemo.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { Author } from '../src/modules/catalogue/author.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookEdition } from '../src/modules/catalogue/bookEdition.model.js';
import { ReadingGoal } from '../src/modules/goals/goal.model.js';
import { ReadingCycle } from '../src/modules/reading/readingCycle.model.js';
import { ReadingOutboxEvent } from '../src/modules/reading/readingOutbox.model.js';
import { ReadingSession } from '../src/modules/reading/readingSession.model.js';
import { Shelf } from '../src/modules/shelves/shelf.model.js';
import { ShelfItem } from '../src/modules/shelves/shelfItem.model.js';
import { UserBook } from '../src/modules/shelves/userBook.model.js';
import { Post } from '../src/modules/social/post.model.js';
import { DailyReadingStat } from '../src/modules/stats/readingStat.model.js';
import { User } from '../src/modules/users/user.model.js';

const testEnv = parseEnv({
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: 'http://localhost:5173',
  RATE_LIMIT_WINDOW_MS: '60000',
  RATE_LIMIT_MAX: '500',
  AUTH_RATE_LIMIT_MAX: '200',
  JWT_ACCESS_SECRET: 'step28-rc-scale-test-secret-key-32-chars',
});

const failingFetch = async () => {
  throw new Error('Simulated upstream provider outage');
};

const app = createApp({
  envConfig: testEnv,
  googleBooksAdapter: createGoogleBooksAdapter({ fetchImpl: failingFetch, envConfig: testEnv }),
  openLibraryAdapter: createOpenLibraryAdapter({ fetchImpl: failingFetch, envConfig: testEnv }),
});

function hasIxScanStage(planNode) {
  if (!planNode || typeof planNode !== 'object') return false;
  if (planNode.stage === 'IXSCAN') return true;
  if (planNode.inputStage && hasIxScanStage(planNode.inputStage)) return true;
  if (Array.isArray(planNode.inputStages)) {
    return planNode.inputStages.some((child) => hasIxScanStage(child));
  }
  return false;
}

describe('Step 28 Performance, Scale, Concurrency, Indexes & Demo Seed Verification (real test MongoDB)', () => {
  beforeAll(async () => {
    await connectDatabase(testEnv.activeMongoUri);
    await Promise.all([
      UserBook.syncIndexes(),
      ShelfItem.syncIndexes(),
      Post.syncIndexes(),
      ReadingSession.syncIndexes(),
      ReadingCycle.syncIndexes(),
    ]);
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      RefreshSession.deleteMany({}),
      Author.deleteMany({}),
      Book.deleteMany({}),
      BookEdition.deleteMany({}),
      UserBook.deleteMany({}),
      Shelf.deleteMany({}),
      ShelfItem.deleteMany({}),
      ReadingGoal.deleteMany({}),
      ReadingCycle.deleteMany({}),
      ReadingSession.deleteMany({}),
      ReadingOutboxEvent.deleteMany({}),
      DailyReadingStat.deleteMany({}),
      Post.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await Promise.all([
      User.deleteMany({}),
      RefreshSession.deleteMany({}),
      Author.deleteMany({}),
      Book.deleteMany({}),
      BookEdition.deleteMany({}),
      UserBook.deleteMany({}),
      Shelf.deleteMany({}),
      ShelfItem.deleteMany({}),
      ReadingGoal.deleteMany({}),
      ReadingCycle.deleteMany({}),
      ReadingSession.deleteMany({}),
      ReadingOutboxEvent.deleteMany({}),
      DailyReadingStat.deleteMany({}),
      Post.deleteMany({}),
    ]);
    await disconnectDatabase();
  });

  it('seeds deterministic demo dataset safely in dev/test only and refuses production', async () => {
    await expect(
      seedDemoDataset({ envConfig: { ...testEnv, NODE_ENV: 'production' } }),
    ).rejects.toThrow(/DEMO_SEED_FORBIDDEN_IN_PRODUCTION/);

    const firstRun = await seedDemoDataset({ envConfig: testEnv });
    expect(firstRun.users).toHaveLength(2);
    expect(firstRun.booksCount).toBe(2);

    // Re-running is idempotent without duplicate errors or multiplied records
    const secondRun = await seedDemoDataset({ envConfig: testEnv });
    expect(secondRun.shelfId).toBe(firstRun.shelfId);
    expect(await User.countDocuments({})).toBe(2);
    expect(await Book.countDocuments({})).toBe(2);
    expect(await Shelf.countDocuments({})).toBe(1);
    expect(await Post.countDocuments({})).toBe(1);
  });

  it('handles large shelves (120 books) and large feeds (80 posts) with aligned IXSCAN indexes and bounded payloads', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'scale_reader@example.com',
      username: 'scale_reader',
      password: 'Password123!',
    });
    expect(reg.status).toBe(201);
    const token = reg.body.data.accessToken;
    const userId = new mongoose.Types.ObjectId(reg.body.data.user.id);

    const author = await Author.create({
      name: 'Scale Author',
      nameNormalized: 'scale author',
    });

    const bookDocs = Array.from({ length: 120 }, (_, i) => ({
      title: `Scale Novel ${String(i).padStart(3, '0')}`,
      titleNormalized: `scale novel ${String(i).padStart(3, '0')}`,
      authors: [author._id],
      reviewStatus: 'approved',
      createdBy: userId,
    }));
    const insertedBooks = await Book.insertMany(bookDocs);

    const userBookDocs = insertedBooks.map((book, idx) => ({
      userId,
      bookId: book._id,
      status: idx % 3 === 0 ? 'reading' : 'want_to_read',
      isArchived: false,
      updatedAt: new Date(Date.now() - idx * 1000),
    }));
    await UserBook.insertMany(userBookDocs);

    const postDocs = Array.from({ length: 80 }, (_, idx) => ({
      authorId: userId,
      type: 'text',
      audience: 'public',
      moderationStatus: 'active',
      text: `Scale community note #${idx}`,
      createdAt: new Date(Date.now() - idx * 1000),
    }));
    await Post.insertMany(postDocs);

    // Verify aligned compound index execution plans (IXSCAN)
    const shelfExplain = await UserBook.collection
      .find({ userId, isArchived: false })
      .sort({ updatedAt: -1 })
      .limit(24)
      .explain('executionStats');
    expect(hasIxScanStage(shelfExplain.queryPlanner.winningPlan)).toBe(true);

    const feedExplain = await Post.collection
      .find({ moderationStatus: 'active', audience: 'public' })
      .sort({ createdAt: -1, _id: -1 })
      .limit(20)
      .explain('executionStats');
    expect(hasIxScanStage(feedExplain.queryPlanner.winningPlan)).toBe(true);

    // Measure paginated API latency & payload bounds
    const startMs = Date.now();
    const booksRes = await request(app)
      .get('/api/v1/me/books?page=1&limit=24')
      .set('Authorization', `Bearer ${token}`);
    const shelfLatencyMs = Date.now() - startMs;

    expect(booksRes.status).toBe(200);
    expect(booksRes.body.data.items).toHaveLength(24);
    expect(booksRes.body.meta.pagination.total).toBe(120);
    expect(shelfLatencyMs).toBeLessThan(3000);

    const feedRes1 = await request(app)
      .get('/api/v1/feed?limit=20')
      .set('Authorization', `Bearer ${token}`);
    expect(feedRes1.status).toBe(200);
    expect(feedRes1.body.data.posts).toHaveLength(20);
    const nextCursor = feedRes1.body.meta?.pagination?.nextCursor;
    expect(nextCursor).toBeTruthy();

    const feedRes2 = await request(app)
      .get(`/api/v1/feed?limit=20&cursor=${encodeURIComponent(nextCursor)}`)
      .set('Authorization', `Bearer ${token}`);
    expect(feedRes2.status).toBe(200);
    expect(feedRes2.body.data.posts).toHaveLength(20);
    const page1Ids = new Set(feedRes1.body.data.posts.map((p) => p.id));
    expect(feedRes2.body.data.posts.every((p) => !page1Ids.has(p.id))).toBe(true);
  });

  it('survives external catalogue provider failures gracefully and enforces idempotency under concurrent session syncs', async () => {
    const demo = await seedDemoDataset({ envConfig: testEnv });
    const loginRes = await request(app).post('/api/v1/auth/login').send({
      identifier: demo.users[0].email,
      password: process.env.DEMO_USER_PASSWORD || 'DemoReader123!',
    });
    expect(loginRes.status).toBe(200);
    const token = loginRes.body.data.accessToken;

    // Search with both external providers throwing errors degrades cleanly using local catalogue
    const searchRes = await request(app)
      .get('/api/v1/books/search?q=Cozy')
      .set('Authorization', `Bearer ${token}`);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.localItems.length).toBeGreaterThanOrEqual(1);
    expect(searchRes.body.meta.providers.googleBooks.status).toBe('unavailable');
    expect(searchRes.body.meta.providers.openLibrary.status).toBe('unavailable');

    // Concurrent identical offline-sync submissions produce exactly 1 persisted session
    const demoBook = await Book.findOne({ titleNormalized: 'the cozy corner chronicles' });
    const demoUserBook = await UserBook.findOne({
      userId: demo.users[0].id,
      bookId: demoBook._id,
    });
    const cycleRes = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${token}`)
      .send({ userBookId: String(demoUserBook._id) });
    expect(cycleRes.status).toBe(201);

    const idempotencyKey = `rc-concurrent-sync-${Date.now()}`;
    const payload = {
      cycleId: cycleRes.body.data.cycle.id,
      idempotencyKey,
      startedAt: '2026-12-06T10:00:00.000Z',
      endedAt: '2026-12-06T10:20:00.000Z',
      segments: [
        {
          startedAt: '2026-12-06T10:00:00.000Z',
          endedAt: '2026-12-06T10:20:00.000Z',
        },
      ],
      endPosition: 25,
    };

    const responses = await Promise.all(
      Array.from({ length: 4 }, () =>
        request(app)
          .post('/api/v1/reading/sessions/offline-sync')
          .set('Authorization', `Bearer ${token}`)
          .send(payload),
      ),
    );

    const okStatuses = responses.filter((r) => r.status === 200 || r.status === 201);
    expect(okStatuses.length).toBe(4);
    expect(
      await ReadingSession.countDocuments({ finishIdempotencyKey: idempotencyKey }),
    ).toBe(1);
  });
});
