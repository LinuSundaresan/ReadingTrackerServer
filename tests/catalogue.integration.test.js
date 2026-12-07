import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { createGoogleBooksAdapter } from '../src/integrations/googleBooks.adapter.js';
import { createOpenLibraryAdapter } from '../src/integrations/openLibrary.adapter.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { Author } from '../src/modules/catalogue/author.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookEdition } from '../src/modules/catalogue/bookEdition.model.js';
import { User } from '../src/modules/users/user.model.js';

const testEnv = parseEnv({
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: 'http://localhost:5173',
  RATE_LIMIT_WINDOW_MS: '60000',
  RATE_LIMIT_MAX: '200',
  PROVIDER_TIMEOUT_MS: '300',
  PROVIDER_CACHE_TTL_MS: '60000',
  PROVIDER_RATE_LIMIT_MAX: '20',
  JWT_ACCESS_SECRET: 'test-suite-jwt-access-secret-key-32-chars',
});

describe('Step 04 catalogue & editions API integration (real test MongoDB)', () => {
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
    ]);
  });

  afterAll(async () => {
    await Promise.all([
      User.deleteMany({}),
      RefreshSession.deleteMany({}),
      Author.deleteMany({}),
      Book.deleteMany({}),
      BookEdition.deleteMany({}),
    ]);
    await disconnectDatabase();
  });

  it('creates manual Malayalam/regional & audiobook works, blocks duplicate/invalid ISBNs, and does not merge ambiguous titles', async () => {
    const app = createApp({ envConfig: testEnv });

    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'cat_reader@example.com',
      username: 'cat_reader',
      password: 'Password123!',
    });
    const token = reg.body.data.accessToken;

    // Invalid ISBN rejected
    const badIsbn = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Bad ISBN Book',
        authors: ['Test Author'],
        isbn: '9780140449139',
      });
    expect(badIsbn.status).toBe(400);
    expect(badIsbn.body.error.code).toBe('INVALID_ISBN');

    // Create manual book with ISBN-10 (no cover -> original fallback)
    const createdIsbn10 = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'The Odyssey',
        authors: ['Homer'],
        language: 'English',
        genres: ['Classics'],
        isbn: '0-14-044913-2',
        pageCount: 541,
        format: 'paperback',
      });
    expect(createdIsbn10.status).toBe(201);
    expect(createdIsbn10.body.data.edition.isbn13).toBe('9780140449136');
    expect(createdIsbn10.body.data.edition.cover.isFallback).toBe(true);
    expect(createdIsbn10.body.data.edition.cover.license).toBe('original_fallback');

    // Submitting equivalent ISBN-13 rejects with 409 DUPLICATE_ISBN
    const dupIsbn13 = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'The Odyssey Duplicate',
        authors: ['Homer'],
        isbn: '9780140449136',
      });
    expect(dupIsbn13.status).toBe(409);
    expect(dupIsbn13.body.error.code).toBe('DUPLICATE_ISBN');

    // Manual Malayalam regional submission without ISBN + audiobook submission with same ambiguous title
    const malayalamBook = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Khasakkinte Itihasam',
        authors: ['O. V. Vijayan'],
        language: 'Malayalam',
        genres: ['Malayalam Literature', 'Literary Fiction'],
        publisher: 'DC Books',
        format: 'paperback',
        isRegionalSubmission: true,
      });
    expect(malayalamBook.status).toBe(201);
    expect(malayalamBook.body.data.book.reviewStatus).toBe('pending_review');

    // Ambiguous title without ISBN must NOT auto-merge
    const ambiguousBook = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Khasakkinte Itihasam',
        authors: ['Different Translator'],
        language: 'English',
        format: 'audiobook',
        audioDurationSeconds: 28800,
      });
    expect(ambiguousBook.status).toBe(201);
    expect(ambiguousBook.body.data.book.id).not.toBe(malayalamBook.body.data.book.id);

    // Search by ISBN-13 finds the ISBN-10 registered book
    const searchByIsbn = await request(app)
      .get('/api/v1/books/search?q=978-0-14-044913-6&source=local')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(searchByIsbn.body.data.localItems).toHaveLength(1);
    expect(searchByIsbn.body.data.localItems[0].title).toBe('The Odyssey');

    // Search by author + language filter
    const searchMalayalam = await request(app)
      .get('/api/v1/books/search?q=Vijayan&language=Malayalam&source=local')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(searchMalayalam.body.data.localItems).toHaveLength(1);

    // Book details, editions, and author endpoints
    const bookDetail = await request(app)
      .get(`/api/v1/books/${malayalamBook.body.data.book.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(bookDetail.body.data.editions).toHaveLength(1);

    const editionsRes = await request(app)
      .get(`/api/v1/books/${ambiguousBook.body.data.book.id}/editions`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(editionsRes.body.data.editions[0].audioDurationSeconds).toBe(28800);

    const authorId = malayalamBook.body.data.book.authors[0].id;
    const authorRes = await request(app)
      .get(`/api/v1/authors/${authorId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(authorRes.body.data.author.name).toBe('O. V. Vijayan');
    expect(authorRes.body.data.books).toHaveLength(1);
  });

  it('searches local first, integrates cached providers with deduplication, falls back on outages, and enforces admin review', async () => {
    let gbCallCount = 0;
    const mockGoogleBooks = createGoogleBooksAdapter({
      envConfig: testEnv,
      async fetchImpl() {
        gbCallCount += 1;
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'gb-vol-1',
                volumeInfo: {
                  title: 'The Odyssey',
                  authors: ['Homer'],
                  industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780140449136' }],
                  language: 'en',
                  infoLink: 'https://books.google.com/books?id=gb-vol-1',
                },
              },
              {
                id: 'gb-vol-2',
                volumeInfo: {
                  title: 'Chemmeen',
                  authors: ['Thakazhi Sivasankara Pillai'],
                  industryIdentifiers: [{ type: 'ISBN_13', identifier: '9788126401239' }],
                  language: 'Malayalam',
                  categories: ['Fiction'],
                  pageCount: 220,
                },
              },
            ],
          }),
          { status: 200 },
        );
      },
    });

    const failingOpenLibrary = createOpenLibraryAdapter({
      envConfig: testEnv,
      async fetchImpl() {
        throw new Error('Open Library upstream outage');
      },
    });

    const app = createApp({
      envConfig: testEnv,
      googleBooksAdapter: mockGoogleBooks,
      openLibraryAdapter: failingOpenLibrary,
    });

    const userReg = await request(app).post('/api/v1/auth/register').send({
      email: 'member@example.com',
      username: 'member_user',
      password: 'Password123!',
    });
    await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: 'reviewer@example.com',
        username: 'reviewer_admin',
        password: 'Password123!',
      })
      .expect(201);
    await User.updateOne({ email: 'reviewer@example.com' }, { $set: { role: 'admin' } });
    const adminLogin = await request(app).post('/api/v1/auth/login').send({
      identifier: 'reviewer@example.com',
      password: 'Password123!',
    });

    const userToken = userReg.body.data.accessToken;
    const adminToken = adminLogin.body.data.accessToken;

    // Regular user creates a pending regional book
    const pendingBook = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        title: 'The Odyssey Local',
        authors: ['Homer'],
        isbn: '9780140449136',
        isRegionalSubmission: true,
      })
      .expect(201);

    // Regular user forbidden from reviewing
    await request(app)
      .patch(`/api/v1/books/${pendingBook.body.data.book.id}/review`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ reviewStatus: 'approved' })
      .expect(403);

    // Admin approves
    const reviewed = await request(app)
      .patch(`/api/v1/books/${pendingBook.body.data.book.id}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reviewStatus: 'approved', reviewNote: 'Verified edition' })
      .expect(200);
    expect(reviewed.body.data.book.reviewStatus).toBe('approved');

    // Search returns local book + deduplicates gb-vol-1 (same ISBN 9780140449136) + returns gb-vol-2,
    // while gracefully reporting openLibrary outage
    const searchRes = await request(app)
      .get('/api/v1/books/search?q=Odyssey')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(searchRes.body.data.localItems).toHaveLength(1);
    expect(searchRes.body.data.externalItems).toHaveLength(1);
    expect(searchRes.body.data.externalItems[0].title).toBe('Chemmeen');
    expect(searchRes.body.meta.providers.googleBooks.status).toBe('ok');
    expect(searchRes.body.meta.providers.openLibrary.status).toBe('unavailable');

    // Repeat query uses provider cache
    const cachedSearchRes = await request(app)
      .get('/api/v1/books/search?q=Odyssey')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(cachedSearchRes.body.meta.providers.googleBooks.cached).toBe(true);
    expect(gbCallCount).toBe(1);
  });
});
