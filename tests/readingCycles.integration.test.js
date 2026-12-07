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
  ]);
}

describe('Step 07 reading cycles and audited progress (real test MongoDB)', () => {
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

  it('tracks audited reading cycles, enforces unit/edition validation, handles audiobooks and unknown lengths, and preserves re-read history', async () => {
    const regA = await request(app).post('/api/v1/auth/register').send({
      email: 'cycleA@example.com',
      username: 'cycle_reader_a',
      password: 'ReaderPassword123!',
    });
    expect(regA.status).toBe(201);
    const tokenA = regA.body.data.accessToken;

    const regB = await request(app).post('/api/v1/auth/register').send({
      email: 'cycleB@example.com',
      username: 'cycle_reader_b',
      password: 'ReaderPassword123!',
    });
    expect(regB.status).toBe(201);
    const tokenB = regB.body.data.accessToken;

    // Book 1 with print edition (250 pages) + second audiobook edition (7200s)
    const book1Res = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Pathummayude Aadu',
        authors: ['Vaikom Muhammad Basheer'],
        language: 'ml',
        pageCount: 250,
        format: 'paperback',
      });
    expect(book1Res.status).toBe(201);
    const book1Id = book1Res.body.data.book.id;
    const printEditionId = book1Res.body.data.edition.id;

    const audioEdition = await BookEdition.create({
      bookId: book1Id,
      title: 'Pathummayude Aadu (Audiobook)',
      language: 'ml',
      format: 'audiobook',
      audioDurationSeconds: 7200,
    });

    // Book 2 with unknown page count
    const book2Res = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Unknown Length Manuscript',
        authors: ['Local Author'],
        language: 'ml',
        format: 'ebook',
      });
    expect(book2Res.status).toBe(201);
    const book2Id = book2Res.body.data.book.id;
    const book2EditionId = book2Res.body.data.edition.id;

    // Add Book 1 to User A library
    const ub1Res = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ bookId: book1Id, selectedEditionId: printEditionId });
    expect(ub1Res.status).toBe(201);
    const userBook1Id = ub1Res.body.data.userBook.id;

    // Start Cycle #1
    const start1Res = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ userBookId: userBook1Id, editionId: printEditionId });
    expect(start1Res.status).toBe(201);
    const cycle1Id = start1Res.body.data.cycle.id;
    expect(start1Res.body.data.cycle.cycleNumber).toBe(1);
    expect(start1Res.body.data.cycle.unit).toBe('page');
    expect(start1Res.body.data.cycle.total).toBe(250);
    expect(start1Res.body.data.cycle.editionSnapshot.pageCount).toBe(250);

    // Reject second simultaneous active cycle for same userBook
    const duplicateActiveRes = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ userBookId: userBook1Id });
    expect(duplicateActiveRes.status).toBe(409);
    expect(duplicateActiveRes.body.error.code).toBe('ACTIVE_CYCLE_EXISTS');

    // Reject invalid progress (> total, fractional page)
    const exceedRes = await request(app)
      .patch(`/api/v1/reading/cycles/${cycle1Id}/progress`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ currentPosition: 260 });
    expect(exceedRes.status).toBe(400);
    expect(exceedRes.body.error.code).toBe('INVALID_PROGRESS');

    const fractionalPageRes = await request(app)
      .patch(`/api/v1/reading/cycles/${cycle1Id}/progress`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ currentPosition: 12.5 });
    expect(fractionalPageRes.status).toBe(400);

    // Reject edition change from another book
    const wrongEditionRes = await request(app)
      .patch(`/api/v1/reading/cycles/${cycle1Id}/progress`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ editionId: book2EditionId });
    expect(wrongEditionRes.status).toBe(400);
    expect(wrongEditionRes.body.error.code).toBe('EDITION_BOOK_MISMATCH');

    // Valid audited progress update + switch to audiobook edition of same book
    const audioUpdateRes = await request(app)
      .patch(`/api/v1/reading/cycles/${cycle1Id}/progress`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        editionId: String(audioEdition._id),
        unit: 'audio_seconds',
        currentPosition: 3600,
        note: 'Switched to audiobook mid-read',
      });
    expect(audioUpdateRes.status).toBe(200);
    expect(audioUpdateRes.body.data.cycle.percentComplete).toBe(50);
    expect(audioUpdateRes.body.data.cycle.total).toBe(7200);
    expect(audioUpdateRes.body.data.cycle.progressAudit).toHaveLength(1);
    expect(audioUpdateRes.body.data.cycle.progressAudit[0]).toMatchObject({
      previousPosition: 0,
      newPosition: 3600,
      previousUnit: 'page',
      newUnit: 'audio_seconds',
      note: 'Switched to audiobook mid-read',
    });

    // Cross-user isolation checks
    const crossUpdate = await request(app)
      .patch(`/api/v1/reading/cycles/${cycle1Id}/progress`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ currentPosition: 4000 });
    expect(crossUpdate.status).toBe(403);

    // Finish Cycle #1
    const finish1Res = await request(app)
      .post(`/api/v1/reading/cycles/${cycle1Id}/finish`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ completionNote: 'Wonderful humor.' });
    expect(finish1Res.status).toBe(200);
    expect(finish1Res.body.data.cycle.status).toBe('completed');
    expect(finish1Res.body.data.cycle.currentPosition).toBe(7200);

    // Reject progress update on completed cycle
    const updateCompletedRes = await request(app)
      .patch(`/api/v1/reading/cycles/${cycle1Id}/progress`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ currentPosition: 100 });
    expect(updateCompletedRes.status).toBe(409);

    // Start Cycle #2 (Re-read on print edition) and abandon it cleanly
    const rereadRes = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        userBookId: userBook1Id,
        editionId: printEditionId,
        unit: 'percentage',
        currentPosition: 20,
      });
    expect(rereadRes.status).toBe(201);
    expect(rereadRes.body.data.cycle.cycleNumber).toBe(2);
    expect(rereadRes.body.data.cycle.isReread).toBe(true);
    const cycle2Id = rereadRes.body.data.cycle.id;

    // Percentage > 100 rejected
    const badPctRes = await request(app)
      .patch(`/api/v1/reading/cycles/${cycle2Id}/progress`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ currentPosition: 105 });
    expect(badPctRes.status).toBe(400);

    const abandonRes = await request(app)
      .post(`/api/v1/reading/cycles/${cycle2Id}/abandon`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ reason: 'Paused for now' });
    expect(abandonRes.status).toBe(200);
    expect(abandonRes.body.data.cycle.status).toBe('abandoned');

    // Verify UserBook has completedCyclesCount === 1 (not incremented on abandon) and status === 'dnf'
    const myBooksRes = await request(app)
      .get('/api/v1/me/books')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(myBooksRes.status).toBe(200);
    expect(myBooksRes.body.data.items[0].completedCyclesCount).toBe(1);
    expect(myBooksRes.body.data.items[0].status).toBe('dnf');

    // Verify both cycles retained in GET /reading/cycles
    const historyRes = await request(app)
      .get(`/api/v1/reading/cycles?userBookId=${userBook1Id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.data.cycles).toHaveLength(2);

    // Unknown page-count case (unit: 'page', total: null)
    const unknownCycleRes = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        bookId: book2Id,
        editionId: book2EditionId,
        unit: 'page',
        currentPosition: 84,
      });
    expect(unknownCycleRes.status).toBe(201);
    expect(unknownCycleRes.body.data.cycle.total).toBeNull();
    expect(unknownCycleRes.body.data.cycle.percentComplete).toBeNull();
  });
});
