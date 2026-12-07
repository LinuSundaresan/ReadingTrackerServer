import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { Author } from '../src/modules/catalogue/author.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookEdition } from '../src/modules/catalogue/bookEdition.model.js';
import { ReadingCycle } from '../src/modules/reading/readingCycle.model.js';
import { ReadingOutboxEvent } from '../src/modules/reading/readingOutbox.model.js';
import { ReadingSession } from '../src/modules/reading/readingSession.model.js';
import { Shelf } from '../src/modules/shelves/shelf.model.js';
import { ShelfItem } from '../src/modules/shelves/shelfItem.model.js';
import { UserBook } from '../src/modules/shelves/userBook.model.js';
import { ProcessedOutboxEvent } from '../src/modules/stats/processedOutboxEvent.model.js';
import { DailyReadingStat } from '../src/modules/stats/readingStat.model.js';
import { reconcileAllReadingStats } from '../src/modules/stats/reconcileStats.js';
import { consumePendingOutboxEvents } from '../src/modules/stats/statsConsumer.service.js';
import { User } from '../src/modules/users/user.model.js';

const testEnv = parseEnv({
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: 'http://localhost:5173',
  RATE_LIMIT_WINDOW_MS: '60000',
  RATE_LIMIT_MAX: '300',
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
    Shelf.deleteMany({}),
    ShelfItem.deleteMany({}),
    ReadingCycle.deleteMany({}),
    ReadingSession.deleteMany({}),
    ReadingOutboxEvent.deleteMany({}),
    DailyReadingStat.deleteMany({}),
    ProcessedOutboxEvent.deleteMany({}),
  ]);
}

describe('Step 12 statistics foundation, outbox consumer, reconciliation & streaks (real test MongoDB)', () => {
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

  it('computes exact fixture totals, separates audio duration, excludes ineligible speed sessions, handles retries/edits/deletes, and reconciles safely', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'stats_reader@example.com',
      username: 'stats_reader',
      password: 'ReaderPassword123!',
    });
    expect(reg.status).toBe(201);
    const token = reg.body.data.accessToken;
    const userId = reg.body.data.user.id;

    // 1. Configure timezone + qualifying streak threshold (10 min/day)
    const prefsRes = await request(app)
      .patch('/api/v1/me/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({
        timezone: 'Asia/Kolkata',
        streakThresholdMinutes: 10,
      });
    expect(prefsRes.status).toBe(200);
    expect(prefsRes.body.data.statsSettings.streakThresholdMinutes).toBe(10);

    // 2. Zero-denominator safety on empty history
    const emptyOverview = await request(app)
      .get('/api/v1/stats/overview')
      .set('Authorization', `Bearer ${token}`);
    expect(emptyOverview.status).toBe(200);
    expect(emptyOverview.body.data.totals.averagePagesPerHour).toBe(0);
    expect(emptyOverview.body.data.totals.currentStreak).toBe(0);
    expect(emptyOverview.body.data.totals.longestStreak).toBe(0);

    // 3. Create 1 print book (Malayalam) and 1 audiobook (English)
    const printBookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'മഞ്ഞ്',
        authors: ['M. T. Vasudevan Nair'],
        language: 'ml',
        genres: ['Literary Fiction'],
        pageCount: 240,
        format: 'paperback',
      });
    expect(printBookRes.status).toBe(201);
    const printBookId = printBookRes.body.data.book.id;

    const audioBookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Murder on the Orient Express',
        authors: ['Agatha Christie'],
        language: 'en',
        genres: ['Mystery'],
        format: 'audiobook',
        audioDurationSeconds: 14400,
      });
    expect(audioBookRes.status).toBe(201);
    const audioBookId = audioBookRes.body.data.book.id;

    await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${token}`)
      .send({ bookId: printBookId, status: 'reading' })
      .expect(201);
    await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${token}`)
      .send({ bookId: audioBookId, status: 'reading' })
      .expect(201);

    const printCycleRes = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${token}`)
      .send({ bookId: printBookId, unit: 'page', currentPosition: 0 });
    expect(printCycleRes.status).toBe(201);
    const printCycleId = printCycleRes.body.data.cycle.id;

    const audioCycleRes = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${token}`)
      .send({ bookId: audioBookId, unit: 'audio_seconds', currentPosition: 0 });
    expect(audioCycleRes.status).toBe(201);
    const audioCycleId = audioCycleRes.body.data.cycle.id;

    const nowMs = Date.now();
    const tTodayEnd = new Date(nowMs - 60 * 1000);
    const tTodayStart = new Date(tTodayEnd.getTime() - 30 * 60 * 1000); // exact 30 min = 1800s

    // Session 1: Timer finish today -> 30 min (1800s), 60 pages (120 p/hr)
    const start1 = await request(app)
      .post('/api/v1/reading/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ cycleId: printCycleId, startedAt: tTodayStart.toISOString(), timezone: 'Asia/Kolkata' });
    expect(start1.status).toBe(201);
    const sess1Id = start1.body.data.session.id;

    const finish1 = await request(app)
      .post(`/api/v1/reading/sessions/${sess1Id}/finish`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        idempotencyKey: 'stats-finish-1',
        endedAt: tTodayEnd.toISOString(),
        endPosition: 60,
      });
    expect(finish1.status).toBe(200);

    // Session 2: Yesterday manual session -> 20 min (1200s), +30 pages (to page 90)
    const yEnd = new Date(nowMs - 24 * 60 * 60 * 1000);
    const yStart = new Date(yEnd.getTime() - 20 * 60 * 1000);
    const manualPrint = await request(app)
      .post('/api/v1/reading/sessions/manual')
      .set('Authorization', `Bearer ${token}`)
      .send({
        cycleId: printCycleId,
        startedAt: yStart.toISOString(),
        endedAt: yEnd.toISOString(),
        timezone: 'Asia/Kolkata',
        endPosition: 90,
      });
    expect(manualPrint.status).toBe(201);
    const manualPrintId = manualPrint.body.data.session.id;

    // Session 3: Audiobook manual session today -> 15 min (900s), must stay in audioMinutes separately
    const audioEnd = new Date(nowMs - 5000);
    const audioStart = new Date(audioEnd.getTime() - 15 * 60 * 1000);
    const manualAudio = await request(app)
      .post('/api/v1/reading/sessions/manual')
      .set('Authorization', `Bearer ${token}`)
      .send({
        cycleId: audioCycleId,
        startedAt: audioStart.toISOString(),
        endedAt: audioEnd.toISOString(),
        timezone: 'Asia/Kolkata',
        endPosition: 900,
      });
    expect(manualAudio.status).toBe(201);
    const audioSessId = manualAudio.body.data.session.id;

    // Session 4: Short 30-second print session with 0 pages -> excluded from reading speed denominator
    const shortEnd = new Date(nowMs - 2000);
    const shortStart = new Date(shortEnd.getTime() - 30 * 1000);
    const shortSess = await request(app)
      .post('/api/v1/reading/sessions/manual')
      .set('Authorization', `Bearer ${token}`)
      .send({
        cycleId: printCycleId,
        startedAt: shortStart.toISOString(),
        endedAt: shortEnd.toISOString(),
        timezone: 'Asia/Kolkata',
      });
    expect(shortSess.status).toBe(201);

    // Complete print cycle
    await request(app)
      .post(`/api/v1/reading/cycles/${printCycleId}/finish`)
      .set('Authorization', `Bearer ${token}`)
      .send({ completionNote: 'Finished' })
      .expect(200);

    // 4. Verify known fixture totals:
    // Print eligible: 90 pages over 3000s (50 min) = 108 pages/hour!
    // Total activeSeconds = 1800 + 1200 + 900 + 30 = 3930s (65.5 min), audio = 900s (15 min)
    // Streak: both yesterday (20 min >= 10) and today (45.5 min >= 10) qualify -> current=2, longest=2
    const overview1 = await request(app)
      .get('/api/v1/stats/overview?preset=30d')
      .set('Authorization', `Bearer ${token}`);
    expect(overview1.status).toBe(200);
    expect(overview1.body.data.totals.activeSeconds).toBe(3930);
    expect(overview1.body.data.totals.activeMinutes).toBe(65.5);
    expect(overview1.body.data.totals.audioSeconds).toBe(900);
    expect(overview1.body.data.totals.audioMinutes).toBe(15);
    expect(overview1.body.data.totals.pageDeltas).toBe(90);
    expect(overview1.body.data.totals.averagePagesPerHour).toBe(108);
    expect(overview1.body.data.totals.sessions).toBe(4);
    expect(overview1.body.data.totals.completedCycles).toBe(1);
    expect(overview1.body.data.totals.uniqueTitles).toBe(2);
    expect(overview1.body.data.totals.currentStreak).toBe(2);
    expect(overview1.body.data.totals.longestStreak).toBe(2);

    // 5. Raise threshold to 25 min -> yesterday (20 min) drops off streak, currentStreak becomes 1
    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({ streakThresholdMinutes: 25 })
      .expect(200);
    const highThresholdOverview = await request(app)
      .get('/api/v1/stats/overview?preset=30d')
      .set('Authorization', `Bearer ${token}`);
    expect(highThresholdOverview.body.data.totals.currentStreak).toBe(1);
    expect(highThresholdOverview.body.data.totals.longestStreak).toBe(1);

    // 6. Retried / duplicate outbox event does NOT inflate totals
    await ReadingOutboxEvent.create({
      eventType: 'ReadingSessionCompleted',
      aggregateType: 'ReadingSession',
      aggregateId: new mongoose.Types.ObjectId(),
      userId,
      idempotencyKey: 'stats-finish-1',
      payload: { sessionId: sess1Id, activeSeconds: 1800 },
    });
    await consumePendingOutboxEvents({ userId });
    const afterRetry = await request(app)
      .get('/api/v1/stats/overview?preset=30d')
      .set('Authorization', `Bearer ${token}`);
    expect(afterRetry.body.data.totals.activeSeconds).toBe(3930);
    expect(afterRetry.body.data.totals.sessions).toBe(4);

    // 7. Breakdown check (genres, languages, authors)
    const breakdownRes = await request(app)
      .get('/api/v1/stats/breakdown?preset=30d')
      .set('Authorization', `Bearer ${token}`);
    expect(breakdownRes.status).toBe(200);
    expect(breakdownRes.body.data.languages.map((l) => l.name)).toContain('ml');
    expect(breakdownRes.body.data.genres.map((g) => g.name)).toContain('Mystery');
    expect(breakdownRes.body.data.authors.map((a) => a.name)).toContain('M. T. Vasudevan Nair');

    // 8. Daily & Heatmap endpoints
    const dailyRes = await request(app)
      .get('/api/v1/stats/daily?preset=30d')
      .set('Authorization', `Bearer ${token}`);
    expect(dailyRes.status).toBe(200);
    expect(dailyRes.body.data.days.length).toBeGreaterThanOrEqual(2);

    const heatmapRes = await request(app)
      .get('/api/v1/stats/heatmap')
      .set('Authorization', `Bearer ${token}`);
    expect(heatmapRes.status).toBe(200);
    expect(heatmapRes.body.data.cells.length).toBeGreaterThanOrEqual(365);

    // 9. Session edit & soft delete propagate cleanly
    const shorterYEnd = new Date(yStart.getTime() + 10 * 60 * 1000); // shrink 20m -> 10m (-600s)
    await request(app)
      .patch(`/api/v1/reading/sessions/${manualPrintId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ endedAt: shorterYEnd.toISOString(), reason: 'Trimmed break' })
      .expect(200);

    await request(app)
      .delete(`/api/v1/reading/sessions/${audioSessId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Logged wrong book' })
      .expect(200);

    const afterCorrection = await request(app)
      .get('/api/v1/stats/overview?preset=30d')
      .set('Authorization', `Bearer ${token}`);
    expect(afterCorrection.body.data.totals.activeSeconds).toBe(2430); // 3930 - 600 - 900
    expect(afterCorrection.body.data.totals.audioSeconds).toBe(0);
    expect(afterCorrection.body.data.totals.sessions).toBe(3);

    // 10. Reconciliation command recovers wiped DailyReadingStat identically from canonical sources
    await DailyReadingStat.deleteMany({ userId });
    const recSummary = await reconcileAllReadingStats({ userId });
    expect(recSummary.reconciledUsersCount).toBe(1);
    const afterReconcile = await request(app)
      .get('/api/v1/stats/overview?preset=30d')
      .set('Authorization', `Bearer ${token}`);
    expect(afterReconcile.body.data.totals.activeSeconds).toBe(2430);
    expect(afterReconcile.body.data.totals.completedCycles).toBe(1);
  });
});
