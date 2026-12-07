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
import { ReadingGoal } from '../src/modules/goals/goal.model.js';
import { GoalPeriodSnapshot } from '../src/modules/goals/goalPeriodSnapshot.model.js';
import { syncGoalsAndPlansFromOutbox } from '../src/modules/goals/goalsConsumer.service.js';
import { ReadingPlan } from '../src/modules/goals/readingPlan.model.js';
import { ReadingCycle } from '../src/modules/reading/readingCycle.model.js';
import { ReadingOutboxEvent } from '../src/modules/reading/readingOutbox.model.js';
import { ReadingSession } from '../src/modules/reading/readingSession.model.js';
import { formatLocalCalendarDate } from '../src/modules/reading/sessionTime.js';
import { Shelf } from '../src/modules/shelves/shelf.model.js';
import { ShelfItem } from '../src/modules/shelves/shelfItem.model.js';
import { UserBook } from '../src/modules/shelves/userBook.model.js';
import { ProcessedOutboxEvent } from '../src/modules/stats/processedOutboxEvent.model.js';
import { DailyReadingStat } from '../src/modules/stats/readingStat.model.js';
import { shiftIsoDate } from '../src/modules/stats/streakUtils.js';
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
    ReadingGoal.deleteMany({}),
    GoalPeriodSnapshot.deleteMany({}),
    ReadingPlan.deleteMany({}),
  ]);
}

describe('Step 13 goals, onboarding defaults, smart planner, missed-day revision & timer outbox (real test MongoDB)', () => {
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

  it('seeds defaults from onboarding, handles goal pause/edit history & timer outbox updates without duplicate inflation', async () => {
    const regA = await request(app).post('/api/v1/auth/register').send({
      email: 'goalsA@example.com',
      username: 'goals_reader_a',
      password: 'ReaderPassword123!',
    });
    expect(regA.status).toBe(201);
    const tokenA = regA.body.data.accessToken;
    const userIdA = regA.body.data.user.id;

    const regB = await request(app).post('/api/v1/auth/register').send({
      email: 'goalsB@example.com',
      username: 'goals_reader_b',
      password: 'ReaderPassword123!',
    });
    const tokenB = regB.body.data.accessToken;

    // 1. Update onboarding/preferences & reminder settings
    const prefRes = await request(app)
      .patch('/api/v1/me/preferences')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        timezone: 'Asia/Kolkata',
        dailyMinutesGoal: 30,
        yearlyBooksGoal: 20,
        reminderSettings: {
          enabled: true,
          preferredTime: '21:30',
          daysOfWeek: [1, 3, 5],
          channel: 'in_app',
          goalDeadlineAlert: true,
        },
        completeOnboarding: true,
      });
    expect(prefRes.status).toBe(200);
    expect(prefRes.body.data.reminderSettings.enabled).toBe(true);
    expect(prefRes.body.data.reminderSettings.preferredTime).toBe('21:30');

    // 2. /goals/progress idempotently seeds Daily Reading Time (30m) + Yearly Book Goal (20 books)
    const prog1 = await request(app)
      .get('/api/v1/goals/progress')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(prog1.status).toBe(200);
    expect(prog1.body.data.todaySummary.target).toBe(30);
    expect(prog1.body.data.annualSummary.target).toBe(20);
    const dailyGoalId = prog1.body.data.todaySummary.goalId;

    // Cross-user isolation check (User B blocked from User A goal)
    await request(app)
      .patch(`/api/v1/goals/${dailyGoalId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ target: 99 })
      .expect(403);

    // 3. Create custom period + weekly pages goal, pause/edit target preserving historical snapshot
    const todayIst = formatLocalCalendarDate(new Date(), 'Asia/Kolkata');
    const customGoalRes = await request(app)
      .post('/api/v1/goals')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Custom Sprint Pages',
        metric: 'pages',
        period: 'custom',
        target: 100,
        customStartDate: shiftIsoDate(todayIst, -3),
        customEndDate: shiftIsoDate(todayIst, 3),
        timezone: 'Asia/Kolkata',
      });
    expect(customGoalRes.status).toBe(201);
    const customGoalId = customGoalRes.body.data.goal.id;

    // Seed a finalized historical snapshot for yesterday on dailyGoal to prove target edits preserve history
    const yesterdayIst = shiftIsoDate(todayIst, -1);
    await GoalPeriodSnapshot.create({
      goalId: dailyGoalId,
      userId: userIdA,
      metric: 'minutes',
      period: 'daily',
      windowStartDate: yesterdayIst,
      windowEndDate: yesterdayIst,
      targetAtWindow: 30,
      achievedValue: 35,
      percentComplete: 100,
      isCompleted: true,
      finalizedAt: new Date(),
    });

    // Pause then resume + edit daily goal target to 45 -> yesterday's snapshot targetAtWindow remains 30
    await request(app)
      .patch(`/api/v1/goals/${dailyGoalId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ action: 'pause' })
      .expect(200);

    const editGoalRes = await request(app)
      .patch(`/api/v1/goals/${dailyGoalId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ action: 'resume', target: 45, note: 'Increasing evening reading block' });
    expect(editGoalRes.status).toBe(200);
    expect(editGoalRes.body.data.goal.target).toBe(45);
    expect(editGoalRes.body.data.goal.history.some((h) => h.action === 'paused')).toBe(true);
    expect(editGoalRes.body.data.goal.history.some((h) => h.action === 'resumed')).toBe(true);

    const yesterdaySnap = await GoalPeriodSnapshot.findOne({
      goalId: dailyGoalId,
      windowStartDate: yesterdayIst,
    });
    expect(yesterdaySnap.targetAtWindow).toBe(30);

    // 4. Create book + cycle, finish timer session -> updates Today Goal + Custom Pages Goal via outbox!
    const bookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'ബാല്യകാലസഖി',
        authors: ['Vaikom Muhammad Basheer'],
        language: 'ml',
        pageCount: 180,
      });
    expect(bookRes.status).toBe(201);
    const bookId = bookRes.body.data.book.id;

    await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ bookId, status: 'reading' })
      .expect(201);

    const cycRes = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ bookId, unit: 'page', currentPosition: 0 });
    expect(cycRes.status).toBe(201);
    const cycleId = cycRes.body.data.cycle.id;

    const endDt = new Date(Date.now() - 5000);
    const startDt = new Date(endDt.getTime() - 20 * 60 * 1000); // exact 20 min
    const startRes = await request(app)
      .post('/api/v1/reading/sessions/start')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ cycleId, startedAt: startDt.toISOString(), timezone: 'Asia/Kolkata' });
    expect(startRes.status).toBe(201);

    await request(app)
      .post(`/api/v1/reading/sessions/${startRes.body.data.session.id}/finish`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        idempotencyKey: 'goal-outbox-k1',
        endedAt: endDt.toISOString(),
        endPosition: 50,
      })
      .expect(200);

    const progAfterTimer = await request(app)
      .get('/api/v1/goals/progress')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(progAfterTimer.status).toBe(200);
    expect(progAfterTimer.body.data.todaySummary.achieved).toBe(20);
    const customGoalAfter = progAfterTimer.body.data.goals.find((g) => g.id === customGoalId);
    expect(customGoalAfter.currentPeriod.achievedValue).toBe(50);

    // Retried duplicate outbox event must not double goal progress
    await ReadingOutboxEvent.create({
      eventType: 'ReadingSessionCompleted',
      aggregateType: 'ReadingSession',
      aggregateId: new mongoose.Types.ObjectId(),
      userId: userIdA,
      idempotencyKey: 'goal-outbox-k1',
      payload: { activeSeconds: 1200 },
    });
    await syncGoalsAndPlansFromOutbox(userIdA);

    const progAfterRetry = await request(app)
      .get('/api/v1/goals/progress')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(progAfterRetry.body.data.todaySummary.achieved).toBe(20);
  });

  it('builds smart plans by pages, handles unknown length by minutes, zero remaining pages, missed-day recalculation, and explicit user acceptance', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'planner@example.com',
      username: 'planner_user',
      password: 'ReaderPassword123!',
    });
    const token = reg.body.data.accessToken;

    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({ timezone: 'UTC', dailyMinutesGoal: 25 })
      .expect(200);

    // 1. Create print book (200 pages) and unknown-length book (no pageCount)
    const printBook = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Planned Print Book',
        authors: ['Author P'],
        language: 'en',
        pageCount: 200,
      });
    const printBookId = printBook.body.data.book.id;

    const unknownBook = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Unknown Length Book',
        authors: ['Author U'],
        language: 'ml',
      });
    const unknownBookId = unknownBook.body.data.book.id;

    const ubPrint = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${token}`)
      .send({ bookId: printBookId, status: 'reading' });
    const ubPrintId = ubPrint.body.data.userBook.id;

    const ubUnknown = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${token}`)
      .send({ bookId: unknownBookId, status: 'reading' });
    const ubUnknownId = ubUnknown.body.data.userBook.id;

    const printCycle = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${token}`)
      .send({ bookId: printBookId, unit: 'page', currentPosition: 50 }); // 150 remaining pages
    const printCycleId = printCycle.body.data.cycle.id;

    // 2. Preview Smart Plan for print book across next 10 days (every day -> 150 / 10 = 15 pages/day)
    const todayUtc = formatLocalCalendarDate(new Date(), 'UTC');
    const deadline10 = shiftIsoDate(todayUtc, 9);
    const previewRes = await request(app)
      .post('/api/v1/reading/plans/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        userBookId: ubPrintId,
        readingCycleId: printCycleId,
        startDate: todayUtc,
        deadlineDate: deadline10,
        readingDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.data.preview.mode).toBe('pages');
    expect(previewRes.body.data.preview.remainingAmount).toBe(150);
    expect(previewRes.body.data.preview.readingDaysCount).toBe(10);
    expect(previewRes.body.data.preview.perDayTarget).toBe(15);

    // 3. Unknown length book automatically plans by dailyMinutesTarget ('minutes')
    const unknownPreview = await request(app)
      .post('/api/v1/reading/plans/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        userBookId: ubUnknownId,
        startDate: todayUtc,
        deadlineDate: shiftIsoDate(todayUtc, 6),
        readingDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        dailyMinutesTarget: 35,
      });
    expect(unknownPreview.status).toBe(200);
    expect(unknownPreview.body.data.preview.mode).toBe('minutes');
    expect(unknownPreview.body.data.preview.isUnknownLength).toBe(true);
    expect(unknownPreview.body.data.preview.perDayTarget).toBe(35);

    // 4. Save plan starting 3 days ago so missed scheduled days trigger gentle recalculation
    const pastStart = shiftIsoDate(todayUtc, -3);
    const createPlanRes = await request(app)
      .post('/api/v1/reading/plans')
      .set('Authorization', `Bearer ${token}`)
      .send({
        userBookId: ubPrintId,
        readingCycleId: printCycleId,
        startDate: pastStart,
        deadlineDate: shiftIsoDate(todayUtc, 4), // 8 days originally, 3 days before today missed!
        readingDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      });
    expect(createPlanRes.status).toBe(201);
    const planId = createPlanRes.body.data.plan.id;
    const originalFirstDate = createPlanRes.body.data.plan.activeSchedule[0].date;
    expect(originalFirstDate).toBe(pastStart);

    // Recalculate after missed days -> pendingRevision proposed without altering activeSchedule yet
    const recalcRes = await request(app)
      .patch(`/api/v1/reading/plans/${planId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ action: 'recalculate', asOfDate: todayUtc });
    expect(recalcRes.status).toBe(200);
    expect(recalcRes.body.data.plan.pendingRevision).toBeTruthy();
    expect(recalcRes.body.data.plan.pendingRevision.missedDates.length).toBe(3);
    expect(recalcRes.body.data.plan.pendingRevision.remainingDaysCount).toBe(5);
    expect(recalcRes.body.data.plan.pendingRevision.perDayTarget).toBe(30); // 150 / 5
    // Active schedule stays untouched until user explicitly accepts
    expect(recalcRes.body.data.plan.activeSchedule[0].date).toBe(pastStart);

    // Explicit acceptance updates activeSchedule and clears pendingRevision
    const acceptRes = await request(app)
      .patch(`/api/v1/reading/plans/${planId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ action: 'accept_revision' });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.data.plan.pendingRevision).toBeNull();
    expect(acceptRes.body.data.plan.activeSchedule[0].date).toBe(todayUtc);
    expect(acceptRes.body.data.plan.activeSchedule[0].plannedAmount).toBe(30);

    // 5. Zero remaining pages edge case: update cycle to page 200 -> preview reports 0 cleanly
    await request(app)
      .patch(`/api/v1/reading/cycles/${printCycleId}/progress`)
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPosition: 200 })
      .expect(200);

    const zeroPreview = await request(app)
      .post('/api/v1/reading/plans/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        userBookId: ubPrintId,
        readingCycleId: printCycleId,
        startDate: todayUtc,
        deadlineDate: shiftIsoDate(todayUtc, 5),
        readingDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      });
    expect(zeroPreview.status).toBe(200);
    expect(zeroPreview.body.data.preview.zeroRemaining).toBe(true);
    expect(zeroPreview.body.data.preview.perDayTarget).toBe(0);
  });
});
