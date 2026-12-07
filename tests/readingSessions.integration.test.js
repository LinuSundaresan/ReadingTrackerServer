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
import {
  computeLiveElapsedSeconds,
  splitSegmentsByLocalDay,
} from '../src/modules/reading/sessionTime.js';
import { Shelf } from '../src/modules/shelves/shelf.model.js';
import { ShelfItem } from '../src/modules/shelves/shelfItem.model.js';
import { UserBook } from '../src/modules/shelves/userBook.model.js';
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
  ]);
}

describe('Step 08 pure UTC/IANA midnight & DST time splitting', () => {
  it('splits segments across local midnight in Asia/Kolkata (+05:30)', () => {
    // 2026-11-30T18:00:00Z = 2026-11-30 23:30 IST; 19:00:00Z = 2026-12-01 00:30 IST
    const result = splitSegmentsByLocalDay(
      [
        {
          startedAt: new Date('2026-11-30T18:00:00.000Z'),
          endedAt: new Date('2026-11-30T19:00:00.000Z'),
        },
      ],
      'Asia/Kolkata',
    );
    expect(result.totalSeconds).toBe(3600);
    expect(result.dailyBuckets).toEqual([
      { date: '2026-11-30', seconds: 1800, timezone: 'Asia/Kolkata' },
      { date: '2026-12-01', seconds: 1800, timezone: 'Asia/Kolkata' },
    ]);
  });

  it('splits segments accurately across DST spring-forward and fall-back in America/New_York', () => {
    // Fall-back: 2026-11-01T03:30:00Z (23:30 EDT Oct 31) -> 07:30:00Z (02:30 EST Nov 1) = 4 elapsed hours
    const fallBack = splitSegmentsByLocalDay(
      [
        {
          startedAt: new Date('2026-11-01T03:30:00.000Z'),
          endedAt: new Date('2026-11-01T07:30:00.000Z'),
        },
      ],
      'America/New_York',
    );
    expect(fallBack.totalSeconds).toBe(14400);
    expect(fallBack.dailyBuckets).toEqual([
      { date: '2026-10-31', seconds: 1800, timezone: 'America/New_York' },
      { date: '2026-11-01', seconds: 12600, timezone: 'America/New_York' },
    ]);

    // Spring-forward: 2026-03-08T04:30:00Z (23:30 EST Mar 7) -> 07:30:00Z (03:30 EDT Mar 8) = 3 elapsed hours
    const springForward = splitSegmentsByLocalDay(
      [
        {
          startedAt: new Date('2026-03-08T04:30:00.000Z'),
          endedAt: new Date('2026-03-08T07:30:00.000Z'),
        },
      ],
      'America/New_York',
    );
    expect(springForward.totalSeconds).toBe(10800);
    expect(springForward.dailyBuckets).toEqual([
      { date: '2026-03-07', seconds: 1800, timezone: 'America/New_York' },
      { date: '2026-03-08', seconds: 9000, timezone: 'America/New_York' },
    ]);
  });

  it('calculates elapsed from UTC timestamps rather than interval counters', () => {
    const now = new Date('2026-11-30T10:05:00.000Z');
    expect(
      computeLiveElapsedSeconds(
        {
          status: 'active',
          accumulatedActiveSeconds: 120,
          activeSegmentStartedAt: new Date('2026-11-30T10:03:30.000Z'),
        },
        now,
      ),
    ).toBe(210);
    expect(
      computeLiveElapsedSeconds(
        {
          status: 'paused',
          accumulatedActiveSeconds: 120,
          activeSegmentStartedAt: null,
        },
        now,
      ),
    ).toBe(120);
  });
});

describe('Step 08 reading timer, replica-set transactions, outbox & audit (real test MongoDB)', () => {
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

  it('excludes paused time, blocks concurrent timers/stale versions, finishes atomically with idempotency & outbox, and audits manual edits/deletes', async () => {
    const regA = await request(app).post('/api/v1/auth/register').send({
      email: 'timerA@example.com',
      username: 'timer_reader_a',
      password: 'ReaderPassword123!',
    });
    expect(regA.status).toBe(201);
    const tokenA = regA.body.data.accessToken;

    const regB = await request(app).post('/api/v1/auth/register').send({
      email: 'timerB@example.com',
      username: 'timer_reader_b',
      password: 'ReaderPassword123!',
    });
    expect(regB.status).toBe(201);
    const tokenB = regB.body.data.accessToken;

    // Set Asia/Kolkata timezone for User A
    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ timezone: 'Asia/Kolkata' });

    const bookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Mayyazhippuzhayude Theerangalil',
        authors: ['M. Mukundan'],
        language: 'ml',
        pageCount: 300,
      });
    expect(bookRes.status).toBe(201);

    const cycleRes = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ bookId: bookRes.body.data.book.id });
    expect(cycleRes.status).toBe(201);
    const cycleId = cycleRes.body.data.cycle.id;

    // Start timer at 23:45 IST (18:15 UTC)
    const startRes = await request(app)
      .post('/api/v1/reading/sessions/start')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        cycleId,
        mode: 'pomodoro',
        pomodoroConfig: { focusMinutes: 25, breakMinutes: 5 },
        ambientSound: 'rain_soft',
        startedAt: '2026-11-30T18:15:00.000Z',
      });
    expect(startRes.status).toBe(201);
    const sessionId = startRes.body.data.session.id;
    expect(startRes.body.data.session.version).toBe(1);

    // Reject second concurrent timer for same user
    const secondTimerRes = await request(app)
      .post('/api/v1/reading/sessions/start')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ cycleId });
    expect(secondTimerRes.status).toBe(409);
    expect(secondTimerRes.body.error.code).toBe('OPEN_SESSION_EXISTS');

    // Cross-user pause rejected
    const crossPauseRes = await request(app)
      .post(`/api/v1/reading/sessions/${sessionId}/pause`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({});
    expect(crossPauseRes.status).toBe(403);

    // Pause at 18:25 UTC (10 minutes = 600s elapsed)
    const pauseRes = await request(app)
      .post(`/api/v1/reading/sessions/${sessionId}/pause`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ expectedVersion: 1, at: '2026-11-30T18:25:00.000Z' });
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.body.data.session.status).toBe('paused');
    expect(pauseRes.body.data.session.accumulatedActiveSeconds).toBe(600);
    expect(pauseRes.body.data.session.version).toBe(2);

    // Stale expectedVersion conflict rejected (concurrent device / tab simulation)
    const staleResumeRes = await request(app)
      .post(`/api/v1/reading/sessions/${sessionId}/resume`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ expectedVersion: 1, at: '2026-11-30T18:40:00.000Z' });
    expect(staleResumeRes.status).toBe(409);
    expect(staleResumeRes.body.error.code).toBe('CONCURRENT_MODIFICATION');

    // Resume at 18:45 UTC (20 paused minutes excluded!)
    const resumeRes = await request(app)
      .post(`/api/v1/reading/sessions/${sessionId}/resume`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ expectedVersion: 2, at: '2026-11-30T18:45:00.000Z' });
    expect(resumeRes.status).toBe(200);
    expect(resumeRes.body.data.session.status).toBe('active');
    expect(resumeRes.body.data.session.version).toBe(3);

    // Active endpoint restores state cleanly for page reload
    const activeGetRes = await request(app)
      .get('/api/v1/reading/sessions/active')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(activeGetRes.status).toBe(200);
    expect(activeGetRes.body.data.session.id).toBe(sessionId);

    // Invalid finish (> total pages 300) inside transaction must fail atomically and leave session active!
    const badFinishRes = await request(app)
      .post(`/api/v1/reading/sessions/${sessionId}/finish`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        idempotencyKey: 'bad-finish-key',
        expectedVersion: 3,
        endedAt: '2026-11-30T18:55:00.000Z',
        endPosition: 999,
      });
    expect(badFinishRes.status).toBe(400);

    // Session must still be active (rolled back)
    const stillActive = await ReadingSession.findById(sessionId);
    expect(stillActive.status).toBe('active');
    expect(await ReadingOutboxEvent.countDocuments({ aggregateId: sessionId })).toBe(0);

    // Valid finish at 18:55 UTC (00:25 IST on Dec 1 -> 15 min on Nov 30 + 5 min on Dec 1? Actually 18:15-18:25=600s Nov 30, 18:45-18:55=600s Dec 1!)
    const finishRes = await request(app)
      .post(`/api/v1/reading/sessions/${sessionId}/finish`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        idempotencyKey: 'finish-key-1',
        expectedVersion: 3,
        endedAt: '2026-11-30T18:55:00.000Z',
        endPosition: 45,
        mood: 'focused',
        note: 'Midnight crossover read',
      });
    expect(finishRes.status).toBe(200);
    expect(finishRes.body.data.session.activeSeconds).toBe(1200);
    expect(finishRes.body.data.session.progressDelta).toBe(45);
    expect(finishRes.body.data.session.progressAttributedDate).toBe('2026-12-01');
    expect(finishRes.body.data.session.dailyBuckets).toEqual([
      { date: '2026-11-30', seconds: 600, timezone: 'Asia/Kolkata' },
      { date: '2026-12-01', seconds: 600, timezone: 'Asia/Kolkata' },
    ]);
    expect(finishRes.body.data.cycle.currentPosition).toBe(45);

    // Outbox event persisted atomically
    const outboxCount = await ReadingOutboxEvent.countDocuments({
      aggregateId: sessionId,
      eventType: 'ReadingSessionCompleted',
    });
    expect(outboxCount).toBe(1);

    // Duplicate finish with same idempotencyKey replays without creating duplicate outbox event
    const replayFinishRes = await request(app)
      .post(`/api/v1/reading/sessions/${sessionId}/finish`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        idempotencyKey: 'finish-key-1',
        expectedVersion: 3,
        endPosition: 80,
      });
    expect(replayFinishRes.status).toBe(200);
    expect(replayFinishRes.body.data.idempotentReplay).toBe(true);
    expect(
      await ReadingOutboxEvent.countDocuments({
        aggregateId: sessionId,
        eventType: 'ReadingSessionCompleted',
      }),
    ).toBe(1);

    // Manual session create -> audited edit -> audited soft delete
    const manualRes = await request(app)
      .post('/api/v1/reading/sessions/manual')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        cycleId,
        startedAt: '2026-11-29T10:00:00.000Z',
        endedAt: '2026-11-29T10:30:00.000Z',
        mood: 'relaxed',
        note: 'Park reading',
      });
    expect(manualRes.status).toBe(201);
    const manualId = manualRes.body.data.session.id;
    expect(manualRes.body.data.session.activeSeconds).toBe(1800);
    expect(manualRes.body.data.session.auditLog).toHaveLength(1);

    const editRes = await request(app)
      .patch(`/api/v1/reading/sessions/${manualId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        endedAt: '2026-11-29T10:45:00.000Z',
        reason: 'Extended by 15 min',
      });
    expect(editRes.status).toBe(200);
    expect(editRes.body.data.session.activeSeconds).toBe(2700);
    expect(editRes.body.data.session.auditLog).toHaveLength(2);

    const deleteRes = await request(app)
      .delete(`/api/v1/reading/sessions/${manualId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ reason: 'Duplicate entry' });
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.data.deleted).toBe(true);

    // Deleted manual session hidden from default list, outbox records all lifecycle events
    const listRes = await request(app)
      .get('/api/v1/reading/sessions')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.sessions).toHaveLength(1);
    expect(listRes.body.data.sessions[0].id).toBe(sessionId);
  });
});
