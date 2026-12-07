import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { Author } from '../src/modules/catalogue/author.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookEdition } from '../src/modules/catalogue/bookEdition.model.js';
import { getTodayForGoal, getIsoWeekday } from '../src/modules/goals/goalPeriodUtils.js';
import { Note } from '../src/modules/journal/note.model.js';
import { ReadingCycle } from '../src/modules/reading/readingCycle.model.js';
import { ReadingOutboxEvent } from '../src/modules/reading/readingOutbox.model.js';
import { ReadingSession } from '../src/modules/reading/readingSession.model.js';
import { UserBook } from '../src/modules/shelves/userBook.model.js';
import { ProcessedOutboxEvent } from '../src/modules/stats/processedOutboxEvent.model.js';
import { DailyReadingStat } from '../src/modules/stats/readingStat.model.js';
import { syncTasksForUser } from '../src/modules/tasks/tasksConsumer.service.js';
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
    Note.deleteMany({}),
    ReadingCycle.deleteMany({}),
    ReadingSession.deleteMany({}),
    ReadingOutboxEvent.deleteMany({}),
    DailyReadingStat.deleteMany({}),
    ProcessedOutboxEvent.deleteMany({}),
    TaskTemplate.deleteMany({}),
    UserTask.deleteMany({}),
  ]);
}

describe('Step 15 Task engine: typed criteria, idempotency, period boundaries & retroactive edits (real test MongoDB)', () => {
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

  it('generates idempotent assignments, evaluates 15 min/day, 100 pages/week, new genre/month & notes, and handles retroactive session edits safely', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'tasks_reader@example.com',
      username: 'tasks_reader',
      password: 'ReaderPassword123!',
    });
    expect(reg.status).toBe(201);
    const token = reg.body.data.accessToken;
    const userId = reg.body.data.user.id;

    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({ timezone: 'Asia/Kolkata' })
      .expect(200);

    // 1. Repeated /tasks/today calls never duplicate assignments
    const firstToday = await request(app)
      .get('/api/v1/tasks/today')
      .set('Authorization', `Bearer ${token}`);
    expect(firstToday.status).toBe(200);
    const initialCount = firstToday.body.data.tasks.length;
    expect(initialCount).toBe(6);

    const secondToday = await request(app)
      .get('/api/v1/tasks/today')
      .set('Authorization', `Bearer ${token}`);
    expect(secondToday.status).toBe(200);
    expect(secondToday.body.data.tasks.length).toBe(initialCount);

    const dbTasksBefore = await UserTask.find({ userId });
    expect(dbTasksBefore.length).toBe(initialCount);

    // 2. Create book with genre Mystery, add to library, start cycle
    const bookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'The Moonstone Case',
        authors: ['Wilkie Collins'],
        genres: ['Mystery'],
        language: 'English',
        format: 'paperback',
        pageCount: 300,
      });
    expect(bookRes.status).toBe(201);
    const book = bookRes.body.data.book;

    const addRes = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${token}`)
      .send({ bookId: book.id, status: 'reading' });
    expect(addRes.status).toBe(201);
    const ubId = addRes.body.data.userBook.id;

    const cycleRes = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${token}`)
      .send({ userBookId: ubId, unit: 'page', total: 300 });
    expect(cycleRes.status).toBe(201);
    const cycleId = cycleRes.body.data.cycle.id;

    // 3. Log a 20-min manual session (105 pages) + 1 reading note + complete cycle
    const endedAt = new Date(Date.now() - 60 * 1000);
    const startedAt = new Date(endedAt.getTime() - 20 * 60 * 1000);
    const sessionRes = await request(app)
      .post('/api/v1/reading/sessions/manual')
      .set('Authorization', `Bearer ${token}`)
      .send({
        cycleId,
        startedAt: startedAt.toISOString(),
        endedAt: endedAt.toISOString(),
        endPosition: 105,
        timezone: 'Asia/Kolkata',
      });
    expect(sessionRes.status).toBe(201);
    const sessionId = sessionRes.body.data.session.id;

    await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        userBookId: ubId,
        noteType: 'note',
        content: 'Clue discovered in chapter two.',
      })
      .expect(201);

    await request(app)
      .post(`/api/v1/reading/cycles/${cycleId}/finish`)
      .set('Authorization', `Bearer ${token}`)
      .send({ completionNote: 'Solved it!' })
      .expect(200);

    // 4. Evaluate and check retries do not duplicate rewards
    const afterDomain = await request(app)
      .get('/api/v1/tasks/today')
      .set('Authorization', `Bearer ${token}`);
    expect(afterDomain.status).toBe(200);

    const byKey = new Map(afterDomain.body.data.tasks.map((t) => [t.templateKey, t]));
    expect(byKey.get('daily_reading_minutes').status).toBe('completed');
    expect(byKey.get('daily_reading_minutes').progressValue).toBe(20);
    expect(byKey.get('daily_reading_minutes').rewardClaimed).toBe(true);
    const origRewardKey = byKey.get('daily_reading_minutes').rewardEventKey;
    expect(origRewardKey).toBeTruthy();

    expect(byKey.get('weekly_pages_sprint').status).toBe('completed');
    expect(byKey.get('weekly_pages_sprint').progressValue).toBe(105);

    expect(byKey.get('monthly_explore_genre').status).toBe('completed');
    expect(byKey.get('monthly_explore_genre').progressValue).toBe(1);

    expect(byKey.get('daily_journal_note').status).toBe('completed');

    // Outbox retry simulation
    await syncTasksForUser(userId);
    const retryCheck = await UserTask.find({ userId, templateKey: 'daily_reading_minutes' });
    expect(retryCheck.length).toBe(1);
    expect(retryCheck[0].rewardEventKey).toBe(origRewardKey);

    // 5. Retroactive edit: delete session -> progress drops to 0, open task reverts cleanly without erasing rewardEventKey guard
    await request(app)
      .delete(`/api/v1/reading/sessions/${sessionId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Logged on wrong book' })
      .expect(200);

    const afterRetroDelete = await request(app)
      .get('/api/v1/tasks/today')
      .set('Authorization', `Bearer ${token}`);
    expect(afterRetroDelete.status).toBe(200);

    const retroByKey = new Map(afterRetroDelete.body.data.tasks.map((t) => [t.templateKey, t]));
    expect(retroByKey.get('daily_reading_minutes').status).toBe('active');
    expect(retroByKey.get('daily_reading_minutes').progressValue).toBe(0);
    expect(retroByKey.get('weekly_pages_sprint').status).toBe('active');
    expect(retroByKey.get('weekly_pages_sprint').progressValue).toBe(0);
    expect(retroByKey.get('daily_reading_minutes').evaluationHistory.length).toBeGreaterThanOrEqual(2);

    // Re-logging another session restores completion using the exact same single rewardEventKey (no duplicate reward)
    const ended2 = new Date(Date.now() - 30 * 1000);
    const started2 = new Date(ended2.getTime() - 16 * 60 * 1000);
    await request(app)
      .post('/api/v1/reading/sessions/manual')
      .set('Authorization', `Bearer ${token}`)
      .send({
        cycleId,
        startedAt: started2.toISOString(),
        endedAt: ended2.toISOString(),
        timezone: 'Asia/Kolkata',
      })
      .expect(201);

    const recompleted = await request(app)
      .get('/api/v1/tasks/today')
      .set('Authorization', `Bearer ${token}`);
    const recompletedMinutes = recompleted.body.data.tasks.find(
      (t) => t.templateKey === 'daily_reading_minutes',
    );
    expect(recompletedMinutes.status).toBe('completed');
    expect(recompletedMinutes.rewardEventKey).toBe(origRewardKey);
  });

  it('respects period boundaries, template version history snapshots, rest days, skip/opt-out, and user isolation', async () => {
    const [regA, regB] = await Promise.all([
      request(app).post('/api/v1/auth/register').send({
        email: 'task_a@example.com',
        username: 'task_user_a',
        password: 'ReaderPassword123!',
      }),
      request(app).post('/api/v1/auth/register').send({
        email: 'task_b@example.com',
        username: 'task_user_b',
        password: 'ReaderPassword123!',
      }),
    ]);
    const tokenA = regA.body.data.accessToken;
    const tokenB = regB.body.data.accessToken;
    const userIdA = regA.body.data.user.id;

    // Seed tasks for User A
    const todayRes = await request(app)
      .get('/api/v1/tasks/today')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(todayRes.status).toBe(200);
    const dailyNoteTask = todayRes.body.data.tasks.find(
      (t) => t.templateKey === 'daily_journal_note',
    );
    const dailyMinTask = todayRes.body.data.tasks.find(
      (t) => t.templateKey === 'daily_reading_minutes',
    );
    expect(dailyMinTask.ruleSnapshot.target).toBe(15);
    expect(dailyMinTask.ruleSnapshot.templateVersion).toBe(1);

    // User B cannot modify User A's task
    const forbidden = await request(app)
      .patch(`/api/v1/tasks/${dailyNoteTask.id}/preferences`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ action: 'skip' });
    expect(forbidden.status).toBe(403);

    // User A skips daily note task and opts out of weekly_sessions_habit
    const weeklySessTask = todayRes.body.data.tasks.find(
      (t) => t.templateKey === 'weekly_sessions_habit',
    );
    const skipRes = await request(app)
      .patch(`/api/v1/tasks/${dailyNoteTask.id}/preferences`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ action: 'skip', skipReason: 'Rest break' });
    expect(skipRes.status).toBe(200);
    expect(skipRes.body.data.updatedTask.status).toBe('skipped');

    const optOutRes = await request(app)
      .patch(`/api/v1/tasks/${weeklySessTask.id}/preferences`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ action: 'opt_out' });
    expect(optOutRes.status).toBe(200);
    expect(optOutRes.body.data.preferences.optedOutTemplateKeys).toContain('weekly_sessions_habit');

    // Mutate TaskTemplate version & target -> historical UserTask.ruleSnapshot MUST stay frozen at v1 / 15
    await TaskTemplate.findOneAndUpdate(
      { key: 'daily_reading_minutes' },
      { $set: { version: 2, 'difficultyTargets.standard': 99 } },
    );

    // Advance across period boundary into next year & check rest day assignment + historical preservation
    const futureDate = '2027-02-14'; // Sunday (weekday 0)
    await request(app)
      .patch('/api/v1/tasks/global/preferences')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        difficulty: 'intense',
        restDays: [getIsoWeekday(futureDate)],
      })
      .expect(200);

    await syncTasksForUser(userIdA, { asOfDate: futureDate, assignCurrentWindow: true });

    const futureToday = await UserTask.find({
      userId: userIdA,
      windowStartDate: futureDate,
    });
    const futureDailyMin = futureToday.find((t) => t.templateKey === 'daily_reading_minutes');
    expect(futureDailyMin).toBeTruthy();
    expect(futureDailyMin.status).toBe('rest_day');
    expect(futureDailyMin.ruleSnapshot.templateVersion).toBe(2);
    expect(futureDailyMin.ruleSnapshot.difficulty).toBe('intense');

    // Verify original window task kept v1 frozen ruleSnapshot and transitioned cleanly to expired (or skipped preserved)
    const historyRes = await request(app)
      .get('/api/v1/tasks/history?period=daily')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(historyRes.status).toBe(200);

    const todayStr = getTodayForGoal('UTC');
    const oldMinTask = historyRes.body.data.tasks.find(
      (t) => t.templateKey === 'daily_reading_minutes' && t.windowStartDate === todayStr,
    );
    expect(oldMinTask).toBeTruthy();
    expect(oldMinTask.ruleSnapshot.target).toBe(15);
    expect(oldMinTask.ruleSnapshot.templateVersion).toBe(1);
    expect(oldMinTask.status).toBe('expired');
  });
});
