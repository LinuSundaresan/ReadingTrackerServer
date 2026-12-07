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
import { UserBook } from '../src/modules/shelves/userBook.model.js';
import { User } from '../src/modules/users/user.model.js';
import { Bookcase } from '../src/modules/virtualLibrary/bookcase.model.js';
import { ShelfPlacement } from '../src/modules/virtualLibrary/shelfPlacement.model.js';
import { VirtualLibrary } from '../src/modules/virtualLibrary/virtualLibrary.model.js';
import { VirtualShelf } from '../src/modules/virtualLibrary/virtualShelf.model.js';

const testEnv = parseEnv({
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: 'http://localhost:5173',
  RATE_LIMIT_WINDOW_MS: '60000',
  RATE_LIMIT_MAX: '500',
  JWT_ACCESS_SECRET: 'test-suite-jwt-access-secret-key-32-chars',
});

const ORIGIN = 'http://localhost:5173';
const app = createApp({ envConfig: testEnv });

describe('Step 25 Offline PWA synchronization backend reconciliation (real test MongoDB)', () => {
  beforeAll(async () => {
    await connectDatabase(testEnv.MONGODB_TEST_URI);
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      RefreshSession.deleteMany({}),
      Book.deleteMany({}),
      Author.deleteMany({}),
      BookEdition.deleteMany({}),
      UserBook.deleteMany({}),
      Shelf.deleteMany({}),
      ReadingCycle.deleteMany({}),
      ReadingSession.deleteMany({}),
      ReadingOutboxEvent.deleteMany({}),
      VirtualLibrary.deleteMany({}),
      Bookcase.deleteMany({}),
      VirtualShelf.deleteMany({}),
      ShelfPlacement.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  async function registerUser(email, username) {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .set('Origin', ORIGIN)
      .send({ email, username, password: 'ReaderPassword123!' });
    return {
      token: res.body.data.accessToken,
      user: res.body.data.user,
    };
  }

  it('reconciles timestamped multi-segment offline sessions idempotently, handles concurrent duplicates, and closes online-started open sessions', async () => {
    const reader1 = await registerUser('off1@example.com', 'off1_reader');
    const reader2 = await registerUser('off2@example.com', 'off2_reader');

    const bookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${reader1.token}`)
      .set('Origin', ORIGIN)
      .send({ title: 'Offline Novel', authors: ['Author O'], pageCount: 200 });
    const bookId = bookRes.body.data.book.id;

    const ubRes = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${reader1.token}`)
      .set('Origin', ORIGIN)
      .send({ bookId, status: 'reading' });
    const userBookId = ubRes.body.data.userBook.id;

    const cycRes = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${reader1.token}`)
      .set('Origin', ORIGIN)
      .send({ userBookId, unit: 'page', total: 200 });
    const cycleId = cycRes.body.data.cycle.id;

    const opKey = 'op_offline_sess_unique_1';
    const payload = {
      idempotencyKey: opKey,
      cycleId,
      startedAt: '2026-12-01T23:45:00.000Z',
      endedAt: '2026-12-02T00:25:00.000Z',
      segments: [
        { startedAt: '2026-12-01T23:45:00.000Z', endedAt: '2026-12-02T00:05:00.000Z' }, // 20m
        { startedAt: '2026-12-02T00:15:00.000Z', endedAt: '2026-12-02T00:25:00.000Z' }, // 10m
      ],
      timezone: 'UTC',
      endPosition: 42,
      unit: 'page',
      mood: 'focused',
      note: 'Read in airplane mode across midnight',
    };

    // Concurrent duplicate submission must create only ONE session & cycle delta
    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/v1/reading/sessions/offline-sync')
        .set('Authorization', `Bearer ${reader1.token}`)
        .set('Origin', ORIGIN)
        .send(payload),
      request(app)
        .post('/api/v1/reading/sessions/offline-sync')
        .set('Authorization', `Bearer ${reader1.token}`)
        .set('Origin', ORIGIN)
        .send(payload),
    ]);

    expect([r1.status, r2.status].sort()).toEqual([200, 201]);
    expect(r1.body.data.session.id).toBe(r2.body.data.session.id);
    expect(r1.body.data.session.activeSeconds).toBe(1800);
    expect(r1.body.data.session.dailyBuckets).toEqual([
      { date: '2026-12-01', seconds: 900, timezone: 'UTC' },
      { date: '2026-12-02', seconds: 900, timezone: 'UTC' },
    ]);

    const cycleAfter = await ReadingCycle.findById(cycleId);
    expect(cycleAfter.currentPosition).toBe(42);
    expect(cycleAfter.progressAudit).toHaveLength(1);

    const outboxCount = await ReadingOutboxEvent.countDocuments({
      userId: reader1.user.id,
      idempotencyKey: opKey,
    });
    expect(outboxCount).toBe(1);

    // Other user cannot sync onto reader1's cycle
    const forbiddenSync = await request(app)
      .post('/api/v1/reading/sessions/offline-sync')
      .set('Authorization', `Bearer ${reader2.token}`)
      .set('Origin', ORIGIN)
      .send({ ...payload, idempotencyKey: 'op_other_user_try' });
    expect(forbiddenSync.status).toBe(403);

    // Reject inverted timestamps
    const badTime = await request(app)
      .post('/api/v1/reading/sessions/offline-sync')
      .set('Authorization', `Bearer ${reader1.token}`)
      .set('Origin', ORIGIN)
      .send({
        idempotencyKey: 'op_bad_time',
        cycleId,
        startedAt: '2026-12-02T01:00:00.000Z',
        endedAt: '2026-12-02T00:30:00.000Z',
      });
    expect(badTime.status).toBe(400);

    // Session started online, then finished while offline, closes original open session cleanly
    const startRes = await request(app)
      .post('/api/v1/reading/sessions/start')
      .set('Authorization', `Bearer ${reader1.token}`)
      .set('Origin', ORIGIN)
      .send({ cycleId, timezone: 'UTC' });
    expect(startRes.status).toBe(201);
    const serverSessionId = startRes.body.data.session.id;

    const finishOnlineViaSync = await request(app)
      .post('/api/v1/reading/sessions/offline-sync')
      .set('Authorization', `Bearer ${reader1.token}`)
      .set('Origin', ORIGIN)
      .send({
        idempotencyKey: 'op_close_open_server_sess',
        cycleId,
        serverSessionId,
        startedAt: startRes.body.data.session.startedAt,
        endedAt: new Date(Date.parse(startRes.body.data.session.startedAt) + 120000).toISOString(),
        segments: [
          {
            startedAt: startRes.body.data.session.startedAt,
            endedAt: new Date(Date.parse(startRes.body.data.session.startedAt) + 120000).toISOString(),
          },
        ],
        endPosition: 60,
        unit: 'page',
      });
    expect(finishOnlineViaSync.status).toBe(201);
    expect(finishOnlineViaSync.body.data.session.id).toBe(serverSessionId);
    expect(finishOnlineViaSync.body.data.session.status).toBe('completed');
    expect(finishOnlineViaSync.body.data.session.activeSeconds).toBe(120);

    const openLeft = await ReadingSession.findOne({ userId: reader1.user.id, isOpen: true });
    expect(openLeft).toBeNull();
  });

  it('rejects stale virtual library layout revisions with 409 and accepts reconciled revision', async () => {
    const reader = await registerUser('liboff@example.com', 'liboff_reader');

    const vlibRes = await request(app)
      .get('/api/v1/virtual-library')
      .set('Authorization', `Bearer ${reader.token}`);
    expect(vlibRes.status).toBe(200);
    const lib = vlibRes.body.data.library;
    const bookcases = vlibRes.body.data.bookcases;
    const shelves = vlibRes.body.data.shelves;

    const baseLayout = {
      expectedRevision: lib.revision,
      bookcases: bookcases.map((b, i) => ({
        id: b.id,
        title: b.title,
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        style: b.style,
        orderIndex: i,
      })),
      shelves: shelves.map((s, i) => ({
        id: s.id,
        bookcaseId: s.bookcaseId,
        label: s.label,
        x: s.x,
        y: s.y,
        width: s.width,
        baselineY: s.baselineY,
        maxCapacity: s.maxCapacity,
        orderIndex: i,
      })),
      placements: [],
      decorations: lib.decorations,
    };

    // Concurrent tab advances revision to 2
    const save1 = await request(app)
      .put(`/api/v1/libraries/${lib.id}/layout`)
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send(baseLayout);
    expect(save1.status).toBe(200);
    expect(save1.body.data.library.revision).toBe(2);

    // Offline queued layout still expecting revision 1 must return 409 with serverRevision: 2
    const conflictRes = await request(app)
      .put(`/api/v1/libraries/${lib.id}/layout`)
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({
        ...baseLayout,
        shelves: baseLayout.shelves.map((s, i) => (i === 0 ? { ...s, label: 'Offline Shelf' } : s)),
      });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.error.code).toBe('REVISION_CONFLICT');
    expect(conflictRes.body.error.details[0].serverRevision).toBe(2);

    // Resolved against latest serverRevision succeeds
    const resolvedRes = await request(app)
      .put(`/api/v1/libraries/${lib.id}/layout`)
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({
        ...baseLayout,
        expectedRevision: conflictRes.body.error.details[0].serverRevision,
        shelves: baseLayout.shelves.map((s, i) => (i === 0 ? { ...s, label: 'Offline Shelf' } : s)),
      });
    expect(resolvedRes.status).toBe(200);
    expect(resolvedRes.body.data.library.revision).toBe(3);
    expect(resolvedRes.body.data.shelves[0].label).toBe('Offline Shelf');
  });
});
