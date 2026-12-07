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
    VirtualLibrary.deleteMany({}),
    Bookcase.deleteMany({}),
    VirtualShelf.deleteMany({}),
    ShelfPlacement.deleteMany({}),
  ]);
}

describe('Step 09 virtual library renderer & idempotent seeding (real test MongoDB)', () => {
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

  it('idempotently seeds default private bookcase, keeps placements separate from reading state, supports Malayalam search, and enforces privacy', async () => {
    const regA = await request(app).post('/api/v1/auth/register').send({
      email: 'virtA@example.com',
      username: 'virt_reader_a',
      password: 'ReaderPassword123!',
    });
    expect(regA.status).toBe(201);
    const tokenA = regA.body.data.accessToken;

    const regB = await request(app).post('/api/v1/auth/register').send({
      email: 'virtB@example.com',
      username: 'virt_reader_b',
      password: 'ReaderPassword123!',
    });
    expect(regB.status).toBe(201);
    const tokenB = regB.body.data.accessToken;

    // Create Malayalam + English books and add to library
    const mlBook = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'ആടുജീവിതം',
        authors: ['Benyamin'],
        language: 'ml',
        pageCount: 200,
      });
    expect(mlBook.status).toBe(201);

    const enBook = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'The Secret Garden',
        authors: ['Frances Hodgson Burnett'],
        language: 'en',
        pageCount: 280,
      });
    expect(enBook.status).toBe(201);

    await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ bookId: mlBook.body.data.book.id, status: 'reading' })
      .expect(201);

    await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ bookId: enBook.body.data.book.id, status: 'want_to_read' })
      .expect(201);

    // Start an active cycle on the Malayalam book at page 50
    const cycRes = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ bookId: mlBook.body.data.book.id, currentPosition: 50 });
    expect(cycRes.status).toBe(201);

    // First call seeds default private library + bookcase + 3 shelves + 2 placements
    const firstRender = await request(app)
      .get('/api/v1/virtual-library')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(firstRender.status).toBe(200);
    expect(firstRender.body.data.library.visibility).toBe('private');
    expect(firstRender.body.data.library.logicalWidth).toBe(1200);
    expect(firstRender.body.data.bookcases).toHaveLength(1);
    expect(firstRender.body.data.shelves).toHaveLength(3);
    expect(firstRender.body.data.placements).toHaveLength(2);
    expect(firstRender.body.data.summary.currentlyReadingCount).toBe(1);

    const libraryId = firstRender.body.data.library.id;
    const mlPlacement = firstRender.body.data.placements.find(
      (p) => p.book?.title === 'ആടുജീവിതം',
    );
    expect(mlPlacement.activeCycle.currentPosition).toBe(50);

    // Second call must remain idempotent without duplicating records
    const secondRender = await request(app)
      .get('/api/v1/virtual-library')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(secondRender.status).toBe(200);
    expect(await VirtualLibrary.countDocuments({ ownerId: regA.body.data.user.id })).toBe(1);
    expect(await Bookcase.countDocuments({ virtualLibraryId: libraryId })).toBe(1);
    expect(await VirtualShelf.countDocuments({ virtualLibraryId: libraryId })).toBe(3);
    expect(await ShelfPlacement.countDocuments({ virtualLibraryId: libraryId })).toBe(2);

    // Search filters placements cleanly
    const searchRes = await request(app)
      .get(`/api/v1/virtual-library?q=${encodeURIComponent('ആടുജീവിതം')}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.placements).toHaveLength(1);

    // Private library inaccessible to another user
    const crossUserRes = await request(app)
      .get(`/api/v1/virtual-library/${libraryId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(crossUserRes.status).toBe(403);
  });
});
