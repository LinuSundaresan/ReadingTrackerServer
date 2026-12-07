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
import { Note } from '../src/modules/journal/note.model.js';
import { Quote } from '../src/modules/journal/quote.model.js';
import { LibraryItem } from '../src/modules/physicalLibrary/libraryItem.model.js';
import { Loan } from '../src/modules/physicalLibrary/loan.model.js';
import { ReadingCycle } from '../src/modules/reading/readingCycle.model.js';
import { ReadingOutboxEvent } from '../src/modules/reading/readingOutbox.model.js';
import { ReadingSession } from '../src/modules/reading/readingSession.model.js';
import { Shelf } from '../src/modules/shelves/shelf.model.js';
import { ShelfItem } from '../src/modules/shelves/shelfItem.model.js';
import { UserBook } from '../src/modules/shelves/userBook.model.js';
import { ProcessedOutboxEvent } from '../src/modules/stats/processedOutboxEvent.model.js';
import { DailyReadingStat } from '../src/modules/stats/readingStat.model.js';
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
    Shelf.deleteMany({}),
    ShelfItem.deleteMany({}),
    LibraryItem.deleteMany({}),
    Loan.deleteMany({}),
    Note.deleteMany({}),
    Quote.deleteMany({}),
    ReadingCycle.deleteMany({}),
    ReadingSession.deleteMany({}),
    ReadingOutboxEvent.deleteMany({}),
    DailyReadingStat.deleteMany({}),
    ProcessedOutboxEvent.deleteMany({}),
    ReadingGoal.deleteMany({}),
    GoalPeriodSnapshot.deleteMany({}),
  ]);
}

describe('Step 14 reports, personal records, CSV exports & Reading Wrapped (real test MongoDB)', () => {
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

  it('returns empty-safe reports and wrapped with zero invented historical stats on fresh accounts', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'empty_reports@example.com',
      username: 'empty_reports_user',
      password: 'ReaderPassword123!',
    });
    expect(reg.status).toBe(201);
    const token = reg.body.data.accessToken;

    const reportsRes = await request(app)
      .get('/api/v1/stats/reports?preset=yearly')
      .set('Authorization', `Bearer ${token}`);
    expect(reportsRes.status).toBe(200);

    const reports = reportsRes.body.data;
    expect(reports.totals.activeMinutes).toBe(0);
    expect(reports.totals.completedCycles).toBe(0);
    expect(reports.monthlySeries).toEqual([]);
    expect(reports.completionStats.completedCycles).toBe(0);
    expect(reports.completionStats.abandonedCycles).toBe(0);
    expect(reports.completionStats.completionRatePercent).toBe(0);
    expect(reports.records.bestDay).toBeNull();
    expect(reports.records.mostPagesDay).toBeNull();
    expect(reports.records.longestSession).toBeNull();
    expect(reports.records.fastestSpeedDay).toBeNull();
    expect(reports.records.longestStreak).toBe(0);

    const wrappedRes = await request(app)
      .get('/api/v1/stats/wrapped?year=2025')
      .set('Authorization', `Bearer ${token}`);
    expect(wrappedRes.status).toBe(200);
    expect(wrappedRes.body.data.hasActivity).toBe(false);
    expect(wrappedRes.body.data.highlights.topBook).toBeNull();
    expect(wrappedRes.body.data.highlights.topAuthor).toBeNull();
    expect(wrappedRes.body.data.totals.booksCompleted).toBe(0);
  });

  it('reconciles monthly, completion vs DNF, records, goals, timezone filters, CSV export, and privacy-safe Reading Wrapped', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'wrapped_private_email@example.com',
      username: 'wrapped_reader',
      password: 'ReaderPassword123!',
    });
    expect(reg.status).toBe(201);
    const token = reg.body.data.accessToken;

    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({
        timezone: 'Asia/Kolkata',
        dailyMinutesGoal: 20,
        yearlyBooksGoal: 12,
        streakThresholdMinutes: 10,
      });

    // Seed goal defaults from onboarding
    const goalsSeed = await request(app)
      .get('/api/v1/goals')
      .set('Authorization', `Bearer ${token}`);
    expect(goalsSeed.status).toBe(200);

    // Book 1 (print, completed) with formula-like author to test CSV neutralization too
    const b1Res = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Khasakkinte Ithihasam',
        authors: ['=SUM(1,1) O. V. Vijayan'],
        genres: ['Literary Fiction'],
        language: 'ml',
        languages: ['ml'],
        format: 'paperback',
        pageCount: 240,
      });
    expect(b1Res.status).toBe(201);
    const b1 = b1Res.body.data.book;
    const b1Ed = b1Res.body.data.edition;

    // Book 2 (to test DNF / abandoned cycle)
    const b2Res = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Dense Monograph',
        authors: ['Academic Author'],
        genres: ['History'],
        language: 'en',
        languages: ['en'],
        format: 'hardcover',
        pageCount: 500,
      });
    expect(b2Res.status).toBe(201);
    const b2 = b2Res.body.data.book;
    const b2Ed = b2Res.body.data.edition;

    const add1 = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${token}`)
      .send({ bookId: b1.id, selectedEditionId: b1Ed.id, status: 'reading' });
    expect(add1.status).toBe(201);
    const ub1 = add1.body.data.userBook;

    const add2 = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${token}`)
      .send({ bookId: b2.id, selectedEditionId: b2Ed.id, status: 'reading' });
    expect(add2.status).toBe(201);
    const ub2 = add2.body.data.userBook;

    // Create private data that MUST NEVER appear in Reading Wrapped
    const privShelf = await request(app)
      .post('/api/v1/shelves')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'PRIVATE_SECRET_SHELF_XYZ', visibility: 'private' });
    expect(privShelf.status).toBe(201);

    const privNote = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        userBookId: ub1.id,
        noteType: 'reflection',
        content: 'CONFIDENTIAL_DIARY_NOTE_DO_NOT_SHARE',
        visibility: 'private',
      });
    expect(privNote.status).toBe(201);

    const privQuote = await request(app)
      .post('/api/v1/quotes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        userBookId: ub1.id,
        excerpt: 'PRIVATE_QUOTE_EXCERPT_TOKEN',
        visibility: 'private',
      });
    expect(privQuote.status).toBe(201);

    const physCopy = await request(app)
      .post('/api/v1/library/items')
      .set('Authorization', `Bearer ${token}`)
      .send({
        editionId: b1Ed.id,
        ownershipType: 'owned',
        purchasePrice: 9876.54,
        currency: 'INR',
        seller: 'PRIVATE_SELLER_STORE_77',
      });
    expect(physCopy.status).toBe(201);

    const loanRes = await request(app)
      .post('/api/v1/library/loans')
      .set('Authorization', `Bearer ${token}`)
      .send({
        libraryItemId: physCopy.body.data.item.id,
        borrowerAlias: 'Secret Friend',
        borrowerContact: 'PRIVATE_BORROWER_PHONE_555',
      });
    expect(loanRes.status).toBe(201);

    // Start cycles and log sessions across UTC midnight boundary (2026-11-10T18:45Z -> 2026-11-11 Asia/Kolkata!)
    const cyc1 = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${token}`)
      .send({ userBookId: ub1.id, unit: 'page', total: 240 });
    expect(cyc1.status).toBe(201);

    const cyc2 = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${token}`)
      .send({ userBookId: ub2.id, unit: 'page', total: 500 });
    expect(cyc2.status).toBe(201);

    const s1 = await request(app)
      .post('/api/v1/reading/sessions/manual')
      .set('Authorization', `Bearer ${token}`)
      .send({
        cycleId: cyc1.body.data.cycle.id,
        startedAt: '2026-11-10T18:45:00.000Z',
        endedAt: '2026-11-10T19:45:00.000Z',
        endPosition: 60,
        timezone: 'Asia/Kolkata',
      });
    expect(s1.status).toBe(201);

    // Complete cycle 1, abandon (DNF) cycle 2
    const fin1 = await request(app)
      .post(`/api/v1/reading/cycles/${cyc1.body.data.cycle.id}/finish`)
      .set('Authorization', `Bearer ${token}`)
      .send({ completionNote: 'Finished' });
    expect(fin1.status).toBe(200);

    const dnf2 = await request(app)
      .post(`/api/v1/reading/cycles/${cyc2.body.data.cycle.id}/abandon`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Not the right time' });
    expect(dnf2.status).toBe(200);

    // Reconcile Reports vs Overview
    const [overviewRes, reportsRes] = await Promise.all([
      request(app)
        .get('/api/v1/stats/overview?from=2026-11-01&to=2026-12-31&timezone=Asia/Kolkata')
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .get('/api/v1/stats/reports?from=2026-11-01&to=2026-12-31&timezone=Asia/Kolkata')
        .set('Authorization', `Bearer ${token}`),
    ]);

    expect(overviewRes.status).toBe(200);
    expect(reportsRes.status).toBe(200);
    const reports = reportsRes.body.data;
    expect(reports.totals.activeMinutes).toBe(overviewRes.body.data.totals.activeMinutes);
    expect(reports.totals.activeMinutes).toBe(60);
    expect(reports.totals.pageDeltas).toBe(60);
    expect(reports.totals.completedCycles).toBe(1);

    expect(reports.monthlySeries.length).toBeGreaterThanOrEqual(1);
    const novRow = reports.monthlySeries.find((m) => m.month === '2026-11');
    expect(novRow).toBeTruthy();
    expect(novRow.activeMinutes).toBe(60);
    expect(novRow.pageDeltas).toBe(60);

    expect(reports.completionStats.completedCycles).toBe(1);
    expect(reports.completionStats.abandonedCycles).toBe(1);
    expect(reports.completionStats.completionRatePercent).toBe(50);

    expect(reports.records.bestDay).toEqual({
      date: '2026-11-11',
      activeMinutes: 60,
    });
    expect(reports.records.mostPagesDay).toEqual({
      date: '2026-11-11',
      pageDelta: 60,
    });
    expect(reports.records.longestSession.bookTitle).toBe('Khasakkinte Ithihasam');
    expect(reports.records.fastestSpeedDay.pagesPerHour).toBe(60);
    expect(reports.goalHistory.snapshots.length).toBeGreaterThanOrEqual(1);

    // Timezone filter verification: under UTC that session sits on 2026-11-10, NOT 2026-11-11
    const tzCheck = await request(app)
      .get('/api/v1/stats/daily?from=2026-11-11&to=2026-11-11&timezone=Asia/Kolkata')
      .set('Authorization', `Bearer ${token}`);
    expect(tzCheck.status).toBe(200);
    expect(tzCheck.body.data.days.length).toBe(1);
    expect(tzCheck.body.data.days[0].date).toBe('2026-11-11');

    // CSV export + spreadsheet formula neutralization check
    const breakdownCsvRes = await request(app)
      .get('/api/v1/stats/export?report=breakdown&preset=all&timezone=Asia/Kolkata')
      .set('Authorization', `Bearer ${token}`);
    expect(breakdownCsvRes.status).toBe(200);
    expect(breakdownCsvRes.headers['content-type']).toContain('text/csv');
    expect(breakdownCsvRes.text).toContain("'=SUM(1,1) O. V. Vijayan");

    const monthlyCsvRes = await request(app)
      .get('/api/v1/stats/export?report=monthly&preset=all&timezone=Asia/Kolkata')
      .set('Authorization', `Bearer ${token}`);
    expect(monthlyCsvRes.status).toBe(200);
    expect(monthlyCsvRes.text).toContain('2026-11,');

    // Annual Reading Wrapped & strict private data exclusion
    const wrappedRes = await request(app)
      .get('/api/v1/stats/wrapped?year=2026&timezone=Asia/Kolkata')
      .set('Authorization', `Bearer ${token}`);
    expect(wrappedRes.status).toBe(200);
    const wrapped = wrappedRes.body.data;
    expect(wrapped.hasActivity).toBe(true);
    expect(wrapped.totals.booksCompleted).toBe(1);
    expect(wrapped.totals.activeMinutes).toBe(60);
    expect(wrapped.highlights.topBook.title).toBe('Khasakkinte Ithihasam');
    expect(wrapped.highlights.topGenre.name).toBe('Literary Fiction');
    expect(wrapped.highlights.topLanguage.name).toBe('ml');

    const serializedWrapped = JSON.stringify(wrapped);
    expect(serializedWrapped).not.toContain('PRIVATE_SECRET_SHELF_XYZ');
    expect(serializedWrapped).not.toContain('CONFIDENTIAL_DIARY_NOTE_DO_NOT_SHARE');
    expect(serializedWrapped).not.toContain('PRIVATE_QUOTE_EXCERPT_TOKEN');
    expect(serializedWrapped).not.toContain('9876.54');
    expect(serializedWrapped).not.toContain('PRIVATE_SELLER_STORE_77');
    expect(serializedWrapped).not.toContain('PRIVATE_BORROWER_PHONE_555');
    expect(serializedWrapped).not.toContain('wrapped_private_email@example.com');
  });
});
