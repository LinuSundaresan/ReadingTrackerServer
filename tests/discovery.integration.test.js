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
    Shelf.deleteMany({}),
    ShelfItem.deleteMany({}),
    VirtualLibrary.deleteMany({}),
    Bookcase.deleteMany({}),
    VirtualShelf.deleteMany({}),
    ShelfPlacement.deleteMany({}),
  ]);
}

async function registerUser(suffix, { role = 'user' } = {}) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .set('Origin', ORIGIN)
    .send({
      email: `disc_${suffix}@example.com`,
      username: `disc_${suffix}`,
      password: 'Password123!',
    });
  expect(res.status).toBe(201);

  if (role === 'admin') {
    await User.updateOne({ _id: res.body.data.user.id }, { $set: { role: 'admin' } });
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ identifier: `disc_${suffix}@example.com`, password: 'Password123!' });
    expect(loginRes.status).toBe(200);
    return {
      user: loginRes.body.data.user,
      token: loginRes.body.data.accessToken,
    };
  }

  return {
    user: res.body.data.user,
    token: res.body.data.accessToken,
  };
}

describe('Step 18 Discovery, recommendations, roulette & verified reading passport (real test MongoDB)', () => {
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

  it('handles cold start, honors personalization opt-out & unwanted exclusions, and never leaks private shelves into trending aggregates', async () => {
    const admin = await registerUser('admin1', { role: 'admin' });
    const privateUser = await registerUser('private1');
    const publicUser = await registerUser('public1');
    const coldUser = await registerUser('cold1');

    // Seed approved books with verified metadata
    const bookARes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        title: 'Khasakkinte Itihasam',
        authors: ['O. V. Vijayan'],
        language: 'Malayalam',
        languages: ['Malayalam'],
        genres: ['Literary Fiction'],
        moods: ['reflective'],
        authorCountry: 'India',
        authorNationalityVerified: true,
        publishedYear: 1969,
        pageCount: 240,
      });
    expect(bookARes.status).toBe(201);
    const bookA = bookARes.body.data.book;

    const bookBRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        title: 'Warm Bakery Evening',
        authors: ['Hana Sato'],
        language: 'English',
        languages: ['English'],
        genres: ['Contemporary', 'Cozy Mystery'],
        moods: ['cozy'],
        publishedYear: 2024,
        pageCount: 290,
      });
    expect(bookBRes.status).toBe(201);
    const bookB = bookBRes.body.data.book;

    // 1. Cold-start user gets starter recommendations and zero fabricated trending
    const coldFeedRes = await request(app)
      .get('/api/v1/discovery/feed')
      .set('Authorization', `Bearer ${coldUser.token}`);
    expect(coldFeedRes.status).toBe(200);
    expect(coldFeedRes.body.data.isColdStart).toBe(true);
    expect(coldFeedRes.body.data.optedOut).toBe(false);
    expect(coldFeedRes.body.data.personalized.length).toBe(2);
    expect(coldFeedRes.body.data.personalized[0].reasons[0]).toMatch(/Starter pick/i);
    expect(coldFeedRes.body.data.trending).toEqual([]);
    expect(coldFeedRes.body.data.newBooks[0].id).toBe(bookB.id);

    // 2. Private user adds bookB to a PRIVATE shelf & DNF -> MUST NOT leak into public trending
    const privShelfRes = await request(app)
      .post('/api/v1/shelves')
      .set('Authorization', `Bearer ${privateUser.token}`)
      .send({ name: 'Secret Shelf', visibility: 'private' });
    expect(privShelfRes.status).toBe(201);
    const privUbRes = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${privateUser.token}`)
      .send({
        bookId: bookB.id,
        status: 'reading',
        shelfIds: [privShelfRes.body.data.shelf.id],
      });
    expect(privUbRes.status).toBe(201);

    const feedAfterPrivate = await request(app)
      .get('/api/v1/discovery/feed')
      .set('Authorization', `Bearer ${coldUser.token}`);
    expect(feedAfterPrivate.body.data.trending).toEqual([]);

    // 3. Public user adds bookA to a PUBLIC shelf -> appears in Trending strictly from public activity
    const pubShelfRes = await request(app)
      .post('/api/v1/shelves')
      .set('Authorization', `Bearer ${publicUser.token}`)
      .send({ name: 'Public Showcase', visibility: 'public' });
    expect(pubShelfRes.status).toBe(201);
    const pubUbRes = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${publicUser.token}`)
      .send({
        bookId: bookA.id,
        status: 'reading',
        shelfIds: [pubShelfRes.body.data.shelf.id],
      });
    expect(pubUbRes.status).toBe(201);

    const feedWithPublicTrend = await request(app)
      .get('/api/v1/discovery/feed')
      .set('Authorization', `Bearer ${coldUser.token}`);
    expect(feedWithPublicTrend.body.data.trending.length).toBe(1);
    expect(feedWithPublicTrend.body.data.trending[0].id).toBe(bookA.id);
    expect(feedWithPublicTrend.body.data.trending[0].publicSignalsCount).toBe(1);

    // Public user opts out of public aggregates -> trending immediately drops bookA back to empty
    await request(app)
      .patch('/api/v1/discovery/preferences')
      .set('Authorization', `Bearer ${publicUser.token}`)
      .set('Origin', ORIGIN)
      .send({ excludeFromPublicAggregates: true })
      .expect(200);

    const feedAfterAggregateOptOut = await request(app)
      .get('/api/v1/discovery/feed')
      .set('Authorization', `Bearer ${coldUser.token}`);
    expect(feedAfterAggregateOptOut.body.data.trending).toEqual([]);

    // 4. Cold user sets Malayalam preference -> explainable rule-based score puts bookA first
    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Authorization', `Bearer ${coldUser.token}`)
      .send({ languages: ['Malayalam'], genres: ['Literary Fiction'] })
      .expect(200);

    const prefFeed = await request(app)
      .get('/api/v1/discovery/feed')
      .set('Authorization', `Bearer ${coldUser.token}`);
    expect(prefFeed.body.data.isColdStart).toBe(false);
    expect(prefFeed.body.data.personalized[0].id).toBe(bookA.id);
    expect(prefFeed.body.data.personalized[0].reasons.join(' ')).toMatch(/Malayalam/i);

    // Exclude unwanted bookA -> disappeared from personalized and newBooks
    await request(app)
      .post('/api/v1/discovery/exclusions')
      .set('Authorization', `Bearer ${coldUser.token}`)
      .set('Origin', ORIGIN)
      .send({ bookId: bookA.id })
      .expect(201);

    const afterExcludeFeed = await request(app)
      .get('/api/v1/discovery/feed')
      .set('Authorization', `Bearer ${coldUser.token}`);
    expect(afterExcludeFeed.body.data.personalized.some((b) => b.id === bookA.id)).toBe(false);

    // Opt out of personalization -> returns optedOut: true, items: []
    await request(app)
      .patch('/api/v1/discovery/preferences')
      .set('Authorization', `Bearer ${coldUser.token}`)
      .set('Origin', ORIGIN)
      .send({ personalizedEnabled: false })
      .expect(200);

    const optedOutFeed = await request(app)
      .get('/api/v1/discovery/feed')
      .set('Authorization', `Bearer ${coldUser.token}`);
    expect(optedOutFeed.body.data.optedOut).toBe(true);
    expect(optedOutFeed.body.data.personalized).toEqual([]);
  });

  it('filters by mood, computes explainable similar books, spins unread-shelf roulette privately, and builds verified-only Reading Passport', async () => {
    const admin = await registerUser('admin2', { role: 'admin' });
    const reader = await registerUser('reader2');

    const seedRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        title: 'Balyakalasakhi',
        authors: ['Vaikom Muhammad Basheer'],
        language: 'Malayalam',
        genres: ['Literary Fiction'],
        moods: ['reflective'],
        authorCountry: 'India',
        authorNationalityVerified: true,
        pageCount: 140,
      });

    const simRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        title: 'Pathummayude Aadu',
        authors: ['Vaikom Muhammad Basheer'],
        language: 'Malayalam',
        genres: ['Literary Fiction', 'Humor'],
        moods: ['cozy', 'reflective'],
        authorCountry: 'India',
        authorNationalityVerified: true,
        pageCount: 160,
      });

    const unverifiedRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        title: 'Mystery Unknown Homeland',
        authors: ['Anonymous Pen'],
        language: 'English',
        genres: ['Mystery'],
        moods: ['suspenseful'],
        authorCountry: 'Spain',
        authorNationalityVerified: false, // unverified -> must NOT appear in verified passport
        pageCount: 210,
      });

    expect(seedRes.status).toBe(201);
    expect(simRes.status).toBe(201);
    expect(unverifiedRes.status).toBe(201);

    const seedBook = seedRes.body.data.book;
    const simBook = simRes.body.data.book;
    const unverifiedBook = unverifiedRes.body.data.book;

    // 1. Mood filter on catalogue search & discovery feed
    const cozySearch = await request(app)
      .get('/api/v1/books/search?mood=cozy&source=local')
      .set('Authorization', `Bearer ${reader.token}`);
    expect(cozySearch.status).toBe(200);
    expect(cozySearch.body.data.localItems.map((b) => b.id)).toEqual([simBook.id]);

    // 2. Similar books returns Pathummayude Aadu for Balyakalasakhi with explainable reasons
    const similarRes = await request(app)
      .get(`/api/v1/discovery/similar/${seedBook.id}`)
      .set('Authorization', `Bearer ${reader.token}`);
    expect(similarRes.status).toBe(200);
    expect(similarRes.body.data.items.length).toBe(1);
    expect(similarRes.body.data.items[0].id).toBe(simBook.id);
    expect(similarRes.body.data.items[0].reasons.join(' ')).toMatch(/Vaikom Muhammad Basheer/);

    // 3. Unread Roulette picks strictly from user's want_to_read shelf
    const shelfRes = await request(app)
      .post('/api/v1/shelves')
      .set('Authorization', `Bearer ${reader.token}`)
      .send({ name: 'Weekend Stack', visibility: 'private' });

    await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${reader.token}`)
      .send({
        bookId: simBook.id,
        status: 'want_to_read',
        shelfIds: [shelfRes.body.data.shelf.id],
      })
      .expect(201);

    // Completed books should NOT be picked by unread roulette, but SHOULD appear in passport
    await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${reader.token}`)
      .send({ bookId: seedBook.id, status: 'completed' })
      .expect(201);
    await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${reader.token}`)
      .send({ bookId: unverifiedBook.id, status: 'completed' })
      .expect(201);

    const rouletteRes = await request(app)
      .get('/api/v1/discovery/roulette?mood=cozy')
      .set('Authorization', `Bearer ${reader.token}`);
    expect(rouletteRes.status).toBe(200);
    expect(rouletteRes.body.data.eligibleCount).toBe(1);
    expect(rouletteRes.body.data.picked.book.id).toBe(simBook.id);

    const emptyRoulette = await request(app)
      .get('/api/v1/discovery/roulette?mood=suspenseful')
      .set('Authorization', `Bearer ${reader.token}`);
    expect(emptyRoulette.status).toBe(200);
    expect(emptyRoulette.body.data.picked).toBeNull();

    // 4. Reading Passport strictly counts verified author countries and counts unverified separately (no fabrication)
    const passportRes = await request(app)
      .get('/api/v1/discovery/passport')
      .set('Authorization', `Bearer ${reader.token}`);
    expect(passportRes.status).toBe(200);
    expect(passportRes.body.data.totalCompletedBooks).toBe(2);
    expect(passportRes.body.data.verifiedBooksCount).toBe(1);
    expect(passportRes.body.data.unverifiedAuthorBooksCount).toBe(1);
    expect(passportRes.body.data.countriesCount).toBe(1);
    expect(passportRes.body.data.countries[0]).toMatchObject({
      country: 'India',
      booksCount: 1,
    });
  });
});
