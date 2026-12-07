import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { XpTransaction } from '../src/modules/achievements/xpTransaction.model.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { Author } from '../src/modules/catalogue/author.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookEdition } from '../src/modules/catalogue/bookEdition.model.js';
import { EventParticipant } from '../src/modules/events/eventParticipant.model.js';
import { DEFAULT_BOOK_BINGO_SQUARES } from '../src/modules/events/eventPresets.js';
import { ReadingEvent } from '../src/modules/events/readingEvent.model.js';
import { ReadingCycle } from '../src/modules/reading/readingCycle.model.js';
import { ReadingOutboxEvent } from '../src/modules/reading/readingOutbox.model.js';
import { ReadingSession } from '../src/modules/reading/readingSession.model.js';
import { UserBlock } from '../src/modules/reviews/userBlock.model.js';
import { UserBook } from '../src/modules/shelves/userBook.model.js';
import { Follow } from '../src/modules/social/follow.model.js';
import { CoinTransaction, UserWallet } from '../src/modules/store/coinTransaction.model.js';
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
const ORIGIN = 'http://localhost:5173';

async function cleanupCollections() {
  await Promise.all([
    User.deleteMany({}),
    RefreshSession.deleteMany({}),
    Author.deleteMany({}),
    Book.deleteMany({}),
    BookEdition.deleteMany({}),
    UserBook.deleteMany({}),
    ReadingCycle.deleteMany({}),
    ReadingSession.deleteMany({}),
    ReadingOutboxEvent.deleteMany({}),
    UserBlock.deleteMany({}),
    Follow.deleteMany({}),
    ReadingEvent.deleteMany({}),
    EventParticipant.deleteMany({}),
    XpTransaction.deleteMany({}),
    CoinTransaction.deleteMany({}),
    UserWallet.deleteMany({}),
  ]);
}

async function registerUser(suffix, { profileVisibility = 'public', languages = ['English'] } = {}) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .set('Origin', ORIGIN)
    .send({
      email: `evt_${suffix}@example.com`,
      username: `evt_${suffix}`,
      password: 'Password123!',
    });
  expect(res.status).toBe(201);

  const prefRes = await request(app)
    .patch('/api/v1/me/preferences')
    .set('Origin', ORIGIN)
    .set('Authorization', `Bearer ${res.body.data.accessToken}`)
    .send({
      languages,
      privacy: { profileVisibility, showReadingActivity: false },
    });
  expect(prefRes.status).toBe(200);

  return {
    user: res.body.data.user,
    accessToken: res.body.data.accessToken,
  };
}

async function createBookAndCycle(accessToken, { title, language = 'English', genres = ['Fiction'] }) {
  const bookRes = await request(app)
    .post('/api/v1/books')
    .set('Origin', ORIGIN)
    .set('Authorization', `Bearer ${accessToken}`)
    .send({
      title,
      authors: ['Event Test Author'],
      language,
      genres,
      pageCount: 200,
      source: 'open_library',
    });
  expect(bookRes.status).toBe(201);

  const ubRes = await request(app)
    .post('/api/v1/me/books')
    .set('Origin', ORIGIN)
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ bookId: bookRes.body.data.book.id, status: 'reading' });
  expect(ubRes.status).toBe(201);

  const cycleRes = await request(app)
    .post('/api/v1/reading/cycles')
    .set('Origin', ORIGIN)
    .set('Authorization', `Bearer ${accessToken}`)
    .send({
      userBookId: ubRes.body.data.userBook.id,
      unit: 'page',
      total: 200,
    });
  expect(cycleRes.status).toBe(201);

  return {
    book: bookRes.body.data.book,
    cycle: cycleRes.body.data.cycle,
  };
}

async function logVerifiedManualSession(
  accessToken,
  cycleId,
  { minutesAgoStart, minutesAgoEnd, endPosition },
) {
  const startedAt = new Date(Date.now() - minutesAgoStart * 60 * 1000).toISOString();
  const endedAt = new Date(Date.now() - minutesAgoEnd * 60 * 1000).toISOString();
  const res = await request(app)
    .post('/api/v1/reading/sessions/manual')
    .set('Origin', ORIGIN)
    .set('Authorization', `Bearer ${accessToken}`)
    .send({
      cycleId,
      startedAt,
      endedAt,
      endPosition,
    });
  expect(res.status).toBe(201);
  return res.body.data.session;
}

describe('Step 21 Events & challenges integration (real test MongoDB)', () => {
  beforeAll(async () => {
    await connectDatabase(testEnv.activeMongoUri);
    await cleanupCollections();
  });

  beforeEach(async () => {
    await cleanupCollections();
  });

  afterAll(async () => {
    await cleanupCollections();
    await disconnectDatabase();
  });

  it('enforces time boundaries, frozen ruleSnapshot, pre-join exclusion default vs opt-in, Malayalam & Book Bingo canonical evaluation, and single reward payout under concurrency', async () => {
    const creator = await registerUser('creator');
    const runner = await registerUser('runner', { languages: ['English', 'Malayalam'] });

    const now = Date.now();
    const startsPast = new Date(now - 2 * 60 * 60 * 1000).toISOString();
    const endsFuture = new Date(now + 48 * 60 * 60 * 1000).toISOString();

    // Past & late-join-closed boundary events rejected on join
    const expiredEvent = await request(app)
      .post('/api/v1/events')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${creator.accessToken}`)
      .send({
        title: 'Expired Challenge',
        startsAt: new Date(now - 5 * 60 * 60 * 1000).toISOString(),
        endsAt: new Date(now - 1 * 60 * 60 * 1000).toISOString(),
        metricCriteria: { criterionType: 'minutes', targetValue: 30 },
      });
    expect(expiredEvent.status).toBe(201);
    expect(
      (
        await request(app)
          .post(`/api/v1/events/${expiredEvent.body.data.event.id}/join`)
          .set('Origin', ORIGIN)
          .set('Authorization', `Bearer ${runner.accessToken}`)
          .send({})
      ).status,
    ).toBe(409);

    const noLateJoinEvent = await request(app)
      .post('/api/v1/events')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${creator.accessToken}`)
      .send({
        title: 'Strict Start Sprint',
        startsAt: startsPast,
        endsAt: endsFuture,
        allowLateJoin: false,
        metricCriteria: { criterionType: 'minutes', targetValue: 30 },
      });
    expect(noLateJoinEvent.status).toBe(201);
    expect(
      (
        await request(app)
          .post(`/api/v1/events/${noLateJoinEvent.body.data.event.id}/join`)
          .set('Origin', ORIGIN)
          .set('Authorization', `Bearer ${runner.accessToken}`)
          .send({})
      ).status,
    ).toBe(409);

    // Malayalam Literature Month: countPreJoinActivity = false (default)
    const malEventRes = await request(app)
      .post('/api/v1/events')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${creator.accessToken}`)
      .send({
        title: 'Malayalam Literature Month',
        category: 'malayalam_literature_month',
        visibility: 'public',
        timezone: 'Asia/Kolkata',
        startsAt: startsPast,
        endsAt: endsFuture,
        allowLateJoin: true,
        countPreJoinActivity: false,
        metricCriteria: {
          criterionType: 'minutes',
          targetValue: 20,
          languageFilter: 'Malayalam',
        },
        reward: {
          xpAmount: 75,
          coinAmount: 30,
          certificateTitle: 'Malayalam Ambassador',
        },
      });
    expect(malEventRes.status).toBe(201);
    const malEventId = malEventRes.body.data.event.id;

    const { cycle: engCycle } = await createBookAndCycle(runner.accessToken, {
      title: 'English Novel',
      language: 'English',
      genres: ['Fiction'],
    });
    const { cycle: malCycle } = await createBookAndCycle(runner.accessToken, {
      title: 'Khasakkinte Itihasam',
      language: 'Malayalam',
      genres: ['Fiction'],
    });

    // Runner logs a 25-min Malayalam session strictly BEFORE joining -> must NOT count
    await logVerifiedManualSession(runner.accessToken, malCycle.id, {
      minutesAgoStart: 40,
      minutesAgoEnd: 15,
      endPosition: 30,
    });

    const joinRes = await request(app)
      .post(`/api/v1/events/${malEventId}/join`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${runner.accessToken}`)
      .send({ leaderboardOptIn: true });
    expect(joinRes.status).toBe(201);
    expect(joinRes.body.data.participant.ruleSnapshot.title).toBe('Malayalam Literature Month');

    // Creator edits event title afterward -> participant's frozen ruleSnapshot stays intact
    await request(app)
      .patch(`/api/v1/events/${malEventId}`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${creator.accessToken}`)
      .send({ title: 'Renamed Malayalam Event' });

    // Pre-join session excluded -> 0 minutes
    const progressBefore = await request(app)
      .get(`/api/v1/events/${malEventId}/progress`)
      .set('Authorization', `Bearer ${runner.accessToken}`);
    expect(progressBefore.status).toBe(200);
    expect(progressBefore.body.data.participant.progressValue).toBe(0);
    expect(progressBefore.body.data.participant.ruleSnapshot.title).toBe(
      'Malayalam Literature Month',
    );

    // Runner logs a 25-min English session AFTER joining -> still 0 for Malayalam filter!
    await logVerifiedManualSession(runner.accessToken, engCycle.id, {
      minutesAgoStart: 12,
      minutesAgoEnd: 0,
      endPosition: 20,
    });
    // Wait: minutesAgoEnd: 0 might happen in the same millisecond before joinedAt? Let's ensure session endedAt > joinedAt by explicitly creating session with future-safe or post-join timestamp (now - 10s..now)!
    // Runner logs a 25-min Malayalam session timestamped AFTER joinAt by backdating participant joinedAt slightly? No: let's log from 1ms after joinedAt or let's update start/end? Remember manual sessions reject future endTime! So let's sleep 15ms or log session ended slightly after joinedAt by waiting 50ms and using minutesAgoStart: 0.4? Wait: activeSeconds = 25m requires startedAt >= joinedAt OR endedAt >= joinedAt! Note eventEvaluator checks `ts = endedAt`! So as long as `endedAt >= joinedAt`, it counts!
    await new Promise((r) => {
      setTimeout(r, 30);
    });
    await logVerifiedManualSession(runner.accessToken, malCycle.id, {
      minutesAgoStart: 25,
      minutesAgoEnd: 0,
      endPosition: 60,
    });

    // Fire two concurrent GET /progress requests -> reward XP & Coins granted ONCE only!
    const [prog1, prog2] = await Promise.all([
      request(app)
        .get(`/api/v1/events/${malEventId}/progress`)
        .set('Authorization', `Bearer ${runner.accessToken}`),
      request(app)
        .get(`/api/v1/events/${malEventId}/progress`)
        .set('Authorization', `Bearer ${runner.accessToken}`),
    ]);
    expect(prog1.status).toBe(200);
    expect(prog2.status).toBe(200);
    expect(prog1.body.data.participant.status).toBe('completed');
    expect(prog1.body.data.participant.progressValue).toBe(25);
    expect(prog1.body.data.participant.certificate.title).toBe('Malayalam Ambassador');

    const [eventXpTxns, eventCoinTxns, wallet] = await Promise.all([
      XpTransaction.find({ userId: runner.user.id, entryType: 'event' }),
      CoinTransaction.find({ userId: runner.user.id, sourceType: 'event' }),
      UserWallet.findOne({ userId: runner.user.id }),
    ]);
    expect(eventXpTxns).toHaveLength(1);
    expect(eventXpTxns[0].amount).toBe(75);
    expect(eventCoinTxns).toHaveLength(1);
    expect(eventCoinTxns[0].amount).toBe(30);
    expect(wallet.balance).toBe(30);

    // Book Bingo with countPreJoinActivity = true counts runner's existing 25m Malayalam Fiction session across top row (sq-1: 20m, sq-2: Fiction, sq-3: Malayalam => 1 full bingo line!)
    const bingoRes = await request(app)
      .post('/api/v1/events')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${creator.accessToken}`)
      .send({
        title: 'Seasonal Book Bingo',
        category: 'book_bingo',
        startsAt: startsPast,
        endsAt: endsFuture,
        countPreJoinActivity: true,
        metricCriteria: {
          criterionType: 'bingo_lines',
          targetValue: 1,
          bingoSquares: DEFAULT_BOOK_BINGO_SQUARES,
        },
        reward: { xpAmount: 40, coinAmount: 15 },
      });
    expect(bingoRes.status).toBe(201);

    await request(app)
      .post(`/api/v1/events/${bingoRes.body.data.event.id}/join`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${runner.accessToken}`)
      .send({});

    const bingoProg = await request(app)
      .get(`/api/v1/events/${bingoRes.body.data.event.id}/progress`)
      .set('Authorization', `Bearer ${runner.accessToken}`);
    expect(bingoProg.status).toBe(200);
    expect(bingoProg.body.data.participant.status).toBe('completed');
    expect(bingoProg.body.data.participant.progressValue).toBeGreaterThanOrEqual(1);
    expect(bingoProg.body.data.participant.bingoCompletedKeys).toEqual(
      expect.arrayContaining(['sq-1', 'sq-2', 'sq-3']),
    );
  });

  it('prevents concurrent capacity oversubscription, enforces privacy, blocks & leaderboard opt-in isolation, and handles leave & event cancellation', async () => {
    const creator = await registerUser('host', { profileVisibility: 'public' });
    const readerB = await registerUser('b_pub', { profileVisibility: 'public' });
    const readerC = await registerUser('c_priv', { profileVisibility: 'private' });
    const outsider = await registerUser('outsider', { profileVisibility: 'public' });

    const startsAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const endsAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    // Capacity = 1 race test
    const capRes = await request(app)
      .post('/api/v1/events')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${creator.accessToken}`)
      .send({
        title: 'Limited Seat Readathon',
        visibility: 'public',
        startsAt,
        endsAt,
        capacity: 1,
        metricCriteria: { criterionType: 'sessions', targetValue: 1 },
      });
    expect(capRes.status).toBe(201);
    const capEventId = capRes.body.data.event.id;

    const [joinB, joinC] = await Promise.all([
      request(app)
        .post(`/api/v1/events/${capEventId}/join`)
        .set('Origin', ORIGIN)
        .set('Authorization', `Bearer ${readerB.accessToken}`)
        .send({ leaderboardOptIn: true }),
      request(app)
        .post(`/api/v1/events/${capEventId}/join`)
        .set('Origin', ORIGIN)
        .set('Authorization', `Bearer ${readerC.accessToken}`)
        .send({ leaderboardOptIn: true }),
    ]);

    const statuses = [joinB.status, joinC.status].sort();
    expect(statuses).toEqual([201, 409]);
    const winner = joinB.status === 201 ? readerB : readerC;
    const loser = joinB.status === 201 ? readerC : readerB;

    const afterRaceEvent = await request(app)
      .get(`/api/v1/events/${capEventId}`)
      .set('Authorization', `Bearer ${creator.accessToken}`);
    expect(afterRaceEvent.body.data.event.participantsCount).toBe(1);

    // Winner leaves -> decrements count to 0 -> loser can now join
    const leaveRes = await request(app)
      .post(`/api/v1/events/${capEventId}/leave`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${winner.accessToken}`)
      .send({});
    expect(leaveRes.status).toBe(200);
    expect(leaveRes.body.data.participantsCount).toBe(0);

    const loserJoin = await request(app)
      .post(`/api/v1/events/${capEventId}/join`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${loser.accessToken}`)
      .send({ leaderboardOptIn: true });
    expect(loserJoin.status).toBe(201);

    // Privacy: Private event hidden from outsider
    const privRes = await request(app)
      .post('/api/v1/events')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${creator.accessToken}`)
      .send({
        title: 'Secret Invitation Challenge',
        visibility: 'private',
        startsAt,
        endsAt,
        metricCriteria: { criterionType: 'pages', targetValue: 50 },
      });
    expect(privRes.status).toBe(201);
    expect(
      (
        await request(app)
          .get(`/api/v1/events/${privRes.body.data.event.id}`)
          .set('Authorization', `Bearer ${outsider.accessToken}`)
      ).status,
    ).toBe(403);

    // Leaderboard privacy: readerC has profileVisibility = 'private' -> omitted from outsider's view;
    // readerB joins unlimited public event with leaderboardOptIn = false -> omitted;
    // blocking creator hides event completely (403 CONTENT_HIDDEN).
    const openEvtRes = await request(app)
      .post('/api/v1/events')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${creator.accessToken}`)
      .send({
        title: 'Open Readathon Leaderboard Test',
        visibility: 'public',
        startsAt,
        endsAt,
        metricCriteria: { criterionType: 'minutes', targetValue: 10 },
      });
    const openId = openEvtRes.body.data.event.id;

    await request(app)
      .post(`/api/v1/events/${openId}/join`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerB.accessToken}`)
      .send({ leaderboardOptIn: false });
    await request(app)
      .post(`/api/v1/events/${openId}/join`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${readerC.accessToken}`)
      .send({ leaderboardOptIn: true });

    const lbOutsider = await request(app)
      .get(`/api/v1/events/${openId}/leaderboard`)
      .set('Authorization', `Bearer ${outsider.accessToken}`);
    expect(lbOutsider.status).toBe(200);
    expect(lbOutsider.body.data.entries).toHaveLength(0);

    // Non-creator cannot cancel; creator cancels -> stops future joins cleanly
    expect(
      (
        await request(app)
          .post(`/api/v1/events/${openId}/cancel`)
          .set('Origin', ORIGIN)
          .set('Authorization', `Bearer ${outsider.accessToken}`)
          .send({})
      ).status,
    ).toBe(403);

    const cancelRes = await request(app)
      .post(`/api/v1/events/${openId}/cancel`)
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${creator.accessToken}`)
      .send({ reason: 'Rescheduling next month' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.event.status).toBe('cancelled');

    expect(
      (
        await request(app)
          .post(`/api/v1/events/${openId}/join`)
          .set('Origin', ORIGIN)
          .set('Authorization', `Bearer ${outsider.accessToken}`)
          .send({})
      ).status,
    ).toBe(409);

    // Bidirectional block hides creator's public event
    await request(app)
      .post('/api/v1/blocks')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer ${outsider.accessToken}`)
      .send({ blockedUserId: creator.user.id });

    expect(
      (
        await request(app)
          .get(`/api/v1/events/${capEventId}`)
          .set('Authorization', `Bearer ${outsider.accessToken}`)
      ).status,
    ).toBe(403);
  });
});
