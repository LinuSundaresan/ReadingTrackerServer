import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { Author } from '../src/modules/catalogue/author.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookEdition } from '../src/modules/catalogue/bookEdition.model.js';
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

describe('Step 05 personal shelves, status, and CSV import/export (real test MongoDB)', () => {
  beforeAll(async () => {
    await connectDatabase(testEnv.activeMongoUri);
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
    ]);
    await disconnectDatabase();
  });

  it('supports multi-shelf membership, non-duplicating status changes, private shelf privacy, and archival preservation', async () => {
    const regA = await request(app).post('/api/v1/auth/register').send({
      email: 'shelf_a@example.com',
      username: 'shelf_alice',
      password: 'Password123!',
    });
    const regB = await request(app).post('/api/v1/auth/register').send({
      email: 'shelf_b@example.com',
      username: 'shelf_bob',
      password: 'Password123!',
    });

    const tokenA = regA.body.data.accessToken;
    const tokenB = regB.body.data.accessToken;

    const bookRes1 = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Aadujeevitham',
        authors: ['Benyamin'],
        language: 'Malayalam',
        isbn: '9788126421237',
      })
      .expect(201);

    const bookRes2 = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Chemmeen',
        authors: ['Thakazhi'],
        language: 'Malayalam',
      })
      .expect(201);

    const ub1 = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        bookId: bookRes1.body.data.book.id,
        status: 'want_to_read',
        tags: ['malayalam'],
      })
      .expect(201);

    const ub2 = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        bookId: bookRes2.body.data.book.id,
        status: 'reading',
      })
      .expect(201);

    const ub1Id = ub1.body.data.userBook.id;
    const ub2Id = ub2.body.data.userBook.id;

    // Create private and public shelves
    const privateShelf = await request(app)
      .post('/api/v1/shelves')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Nightstand', visibility: 'private' })
      .expect(201);

    const publicShelf = await request(app)
      .post('/api/v1/shelves')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Favorites 2026', visibility: 'public' })
      .expect(201);

    const privateShelfId = privateShelf.body.data.shelf.id;
    const publicShelfId = publicShelf.body.data.shelf.id;

    // Add book 1 to BOTH shelves (idempotent on repeat)
    await request(app)
      .post(`/api/v1/shelves/${privateShelfId}/books`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ userBookId: ub1Id })
      .expect(201);
    await request(app)
      .post(`/api/v1/shelves/${privateShelfId}/books`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ userBookId: ub1Id })
      .expect(201);
    await request(app)
      .post(`/api/v1/shelves/${publicShelfId}/books`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ userBookId: ub1Id })
      .expect(201);
    await request(app)
      .post(`/api/v1/shelves/${publicShelfId}/books`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ userBookId: ub2Id })
      .expect(201);

    // Reorder public shelf items
    await request(app)
      .patch(`/api/v1/shelves/${publicShelfId}/books`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ userBookIds: [ub2Id, ub1Id] })
      .expect(200);

    // Change status multiple times -> must NOT duplicate shelf memberships
    await request(app)
      .patch(`/api/v1/me/books/${ub1Id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'reading', favourite: true })
      .expect(200);
    await request(app)
      .patch(`/api/v1/me/books/${ub1Id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'completed' })
      .expect(200);

    const membershipCount = await ShelfItem.countDocuments({ userBookId: ub1Id });
    expect(membershipCount).toBe(2);

    // Private shelf stays private from Bob & unauthenticated callers; public shelf is readable
    await request(app).get(`/api/v1/shelves/${privateShelfId}`).expect(401);
    await request(app)
      .get(`/api/v1/shelves/${privateShelfId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(403);
    await request(app)
      .patch(`/api/v1/me/books/${ub1Id}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ status: 'dnf' })
      .expect(403);

    const publicView = await request(app)
      .get(`/api/v1/shelves/${publicShelfId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);
    expect(publicView.body.data.books.map((b) => b.id)).toEqual([ub2Id, ub1Id]);

    // Simulate completed reading cycle count before archival
    await UserBook.updateOne({ _id: ub1Id }, { $set: { completedCyclesCount: 2 } });

    // Archive hides book from default library while preserving UserBook & completedCyclesCount
    await request(app)
      .delete(`/api/v1/me/books/${ub1Id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    const defaultList = await request(app)
      .get('/api/v1/me/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(defaultList.body.data.items.map((b) => b.id)).toEqual([ub2Id]);

    const archivedDoc = await UserBook.findById(ub1Id);
    expect(archivedDoc.isArchived).toBe(true);
    expect(archivedDoc.completedCyclesCount).toBe(2);
  });

  it('previews Goodreads CSV with row errors, imports safely on repeat, and exports CSV/JSON securely', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'csv_reader@example.com',
      username: 'csv_reader',
      password: 'Password123!',
    });
    const token = reg.body.data.accessToken;

    const csvPayload = [
      'Title,Author,ISBN13,Exclusive Shelf,Bookshelves',
      '"=The Hobbit",J.R.R. Tolkien,="9780547928227",read,"favorites,fantasy"',
      'Khasakkinte Itihasam,O. V. Vijayan,,currently-reading,malayalam-classics',
      'Broken Row,Someone,9780140449139,to-read,bad-isbn',
    ].join('\n');

    // Preview mode must not mutate MongoDB
    const previewRes = await request(app)
      .post('/api/v1/imports/books')
      .set('Authorization', `Bearer ${token}`)
      .send({ csvContent: csvPayload, mode: 'preview' })
      .expect(200);

    expect(previewRes.body.data.summary).toEqual({
      totalParsedRows: 2,
      toCreateCount: 2,
      alreadyInLibraryCount: 0,
      errorCount: 1,
    });
    expect(previewRes.body.data.errors[0].rowNumber).toBe(4);
    expect(await UserBook.countDocuments({})).toBe(0);

    // First commit
    const commit1 = await request(app)
      .post('/api/v1/imports/books')
      .set('Authorization', `Bearer ${token}`)
      .send({ csvContent: csvPayload, mode: 'commit' })
      .expect(200);

    expect(commit1.body.data.summary.createdInLibraryCount).toBe(2);
    expect(commit1.body.data.summary.errorCount).toBe(1);

    // Repeated import is safe & idempotent (zero duplicate UserBooks or ShelfItems)
    const commit2 = await request(app)
      .post('/api/v1/imports/books')
      .set('Authorization', `Bearer ${token}`)
      .send({ csvContent: csvPayload, mode: 'commit' })
      .expect(200);

    expect(commit2.body.data.summary.createdInLibraryCount).toBe(0);
    expect(commit2.body.data.summary.updatedOrExistingCount).toBe(2);
    expect(await UserBook.countDocuments({})).toBe(2);
    expect(await Shelf.countDocuments({})).toBe(3);

    // Export CSV neutralizes leading `=` formula prefix
    const csvExport = await request(app)
      .get('/api/v1/exports/books?format=csv')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(csvExport.headers['content-type']).toContain('text/csv');
    expect(csvExport.text).toContain("'=The Hobbit");

    const jsonExport = await request(app)
      .get('/api/v1/exports/books?format=json')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(jsonExport.body.data.books).toHaveLength(2);
    expect(jsonExport.body.data.shelves).toHaveLength(3);
  });
});
