import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { Author } from '../src/modules/catalogue/author.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookEdition } from '../src/modules/catalogue/bookEdition.model.js';
import { Review } from '../src/modules/reviews/review.model.js';
import { ReviewLike } from '../src/modules/reviews/reviewLike.model.js';
import { ReviewReport } from '../src/modules/reviews/reviewReport.model.js';
import { UserBlock } from '../src/modules/reviews/userBlock.model.js';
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
    Review.deleteMany({}),
    ReviewLike.deleteMany({}),
    ReviewReport.deleteMany({}),
    UserBlock.deleteMany({}),
  ]);
}

async function registerUser(suffix, { role = 'user', profileVisibility = 'private' } = {}) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .set('Origin', ORIGIN)
    .send({
      email: `rev_${suffix}@example.com`,
      username: `rev_${suffix}`,
      password: 'Password123!',
    });
  expect(res.status).toBe(201);

  if (role === 'admin' || profileVisibility !== 'private') {
    await User.updateOne(
      { _id: res.body.data.user.id },
      {
        $set: {
          role,
          'preferences.privacy.profileVisibility': profileVisibility,
        },
      },
    );
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ identifier: `rev_${suffix}@example.com`, password: 'Password123!' });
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

describe('Step 19 Ratings & reviews, aggregates, spoilers, blocks & cursor pagination (real test MongoDB)', () => {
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

  it('rejects invalid ratings & duplicate reviews, recomputes aggregates on edit/delete, and supports likes, sorting & cursor pagination', async () => {
    const admin = await registerUser('admin1', { role: 'admin' });
    const readerA = await registerUser('a1');
    const readerB = await registerUser('b1');
    const readerC = await registerUser('c1');

    const bookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        title: 'Naalukettu',
        authors: ['M. T. Vasudevan Nair'],
        language: 'Malayalam',
        genres: ['Literary Fiction'],
        pageCount: 220,
      });
    expect(bookRes.status).toBe(201);
    const bookId = bookRes.body.data.book.id;

    // Reject invalid ratings (0, 6, float 3.5, string)
    for (const badRating of [0, 6, 3.5, 'five']) {
      const badRes = await request(app)
        .post(`/api/v1/books/${bookId}/reviews`)
        .set('Authorization', `Bearer ${readerA.token}`)
        .set('Origin', ORIGIN)
        .send({ rating: badRating });
      expect(badRes.status).toBe(400);
    }

    // Reader A creates review with spoiler & HTML chars -> XSS stripped
    const revARes = await request(app)
      .post(`/api/v1/books/${bookId}/reviews`)
      .set('Authorization', `Bearer ${readerA.token}`)
      .set('Origin', ORIGIN)
      .send({
        rating: 5,
        text: '<script>alert(1)</script>Unforgettable ending in the courtyard.',
        containsSpoiler: true,
      });
    expect(revARes.status).toBe(201);
    expect(revARes.body.data.review.text).not.toContain('<script>');
    expect(revARes.body.data.review.containsSpoiler).toBe(true);
    expect(revARes.body.data.ratingStats).toMatchObject({
      averageRating: 5,
      ratingsCount: 1,
    });
    const revAId = revARes.body.data.review.id;

    // Duplicate active review for same user/book rejected (409 DUPLICATE_REVIEW)
    const dupRes = await request(app)
      .post(`/api/v1/books/${bookId}/reviews`)
      .set('Authorization', `Bearer ${readerA.token}`)
      .set('Origin', ORIGIN)
      .send({ rating: 4 });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('DUPLICATE_REVIEW');

    // Reader B creates rating-only review (3) and Reader C creates review (4)
    const revBRes = await request(app)
      .post(`/api/v1/books/${bookId}/reviews`)
      .set('Authorization', `Bearer ${readerB.token}`)
      .set('Origin', ORIGIN)
      .send({ rating: 3 });
    expect(revBRes.status).toBe(201);
    const revBId = revBRes.body.data.review.id;

    const revCRes = await request(app)
      .post(`/api/v1/books/${bookId}/reviews`)
      .set('Authorization', `Bearer ${readerC.token}`)
      .set('Origin', ORIGIN)
      .send({ rating: 4, text: 'Quiet, steady pacing.' });
    expect(revCRes.status).toBe(201);
    expect(revCRes.body.data.ratingStats).toMatchObject({
      averageRating: 4,
      ratingsCount: 3,
    });

    // Non-owner edit rejected (403); owner edit updates aggregate
    const forbiddenEdit = await request(app)
      .patch(`/api/v1/reviews/${revAId}`)
      .set('Authorization', `Bearer ${readerC.token}`)
      .set('Origin', ORIGIN)
      .send({ rating: 1 });
    expect(forbiddenEdit.status).toBe(403);

    const editBRes = await request(app)
      .patch(`/api/v1/reviews/${revBId}`)
      .set('Authorization', `Bearer ${readerB.token}`)
      .set('Origin', ORIGIN)
      .send({ rating: 2, text: 'Updated after second read.' });
    expect(editBRes.status).toBe(200);
    // (5 + 2 + 4) / 3 = 3.67
    expect(editBRes.body.data.ratingStats.averageRating).toBe(3.67);

    // Helpful like + sort + cursor pagination (limit=2 -> 2 then 1)
    const likeRes = await request(app)
      .post(`/api/v1/reviews/${revAId}/like`)
      .set('Authorization', `Bearer ${readerB.token}`)
      .set('Origin', ORIGIN);
    expect(likeRes.status).toBe(200);
    expect(likeRes.body.data.likesCount).toBe(1);

    const page1 = await request(app)
      .get(`/api/v1/books/${bookId}/reviews?sort=helpful&limit=2`)
      .set('Authorization', `Bearer ${readerB.token}`);
    expect(page1.status).toBe(200);
    expect(page1.body.data.reviews.length).toBe(2);
    expect(page1.body.data.reviews[0].id).toBe(revAId);
    expect(page1.body.data.reviews[0].likedByMe).toBe(true);
    expect(page1.body.meta.pagination.hasMore).toBe(true);

    const page2 = await request(app)
      .get(
        `/api/v1/books/${bookId}/reviews?sort=helpful&limit=2&cursor=${page1.body.meta.pagination.nextCursor}`,
      )
      .set('Authorization', `Bearer ${readerB.token}`);
    expect(page2.status).toBe(200);
    expect(page2.body.data.reviews.length).toBe(1);
    expect(page2.body.meta.pagination.hasMore).toBe(false);

    // Lowest sort puts Reader B (rating: 2) first
    const lowestPage = await request(app).get(`/api/v1/books/${bookId}/reviews?sort=lowest&limit=5`);
    expect(lowestPage.status).toBe(200);
    expect(lowestPage.body.data.reviews[0].rating).toBe(2);

    // Hide spoilers query masks spoiler text
    const maskedPage = await request(app).get(
      `/api/v1/books/${bookId}/reviews?hideSpoilers=true`,
    );
    const spoilerItem = maskedPage.body.data.reviews.find((r) => r.id === revAId);
    expect(spoilerItem.containsSpoiler).toBe(true);
    expect(spoilerItem.text).toBeNull();

    // Delete Reader B's review -> aggregate recomputes strictly to (5 + 4)/2 = 4.5, count 2
    const delBRes = await request(app)
      .delete(`/api/v1/reviews/${revBId}`)
      .set('Authorization', `Bearer ${readerB.token}`)
      .set('Origin', ORIGIN);
    expect(delBRes.status).toBe(200);
    expect(delBRes.body.data.ratingStats).toMatchObject({
      averageRating: 4.5,
      ratingsCount: 2,
    });

    // Reader B can re-create a new review cleanly after deleting old one
    const recreateB = await request(app)
      .post(`/api/v1/books/${bookId}/reviews`)
      .set('Authorization', `Bearer ${readerB.token}`)
      .set('Origin', ORIGIN)
      .send({ rating: 3 });
    expect(recreateB.status).toBe(201);
    expect(recreateB.body.data.ratingStats).toMatchObject({
      averageRating: 4,
      ratingsCount: 3,
    });
  });

  it('enforces report rules, moderation hiding aggregate recompute, profile visibility, and bidirectional block hiding', async () => {
    const admin = await registerUser('admin2', { role: 'admin' });
    const privateReviewer = await registerUser('priv2', { profileVisibility: 'private' });
    const publicReviewer = await registerUser('pub2', { profileVisibility: 'public' });
    const rater1 = await registerUser('r1');
    const rater2 = await registerUser('r2');

    const bookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        title: 'Chemmeen',
        authors: ['Thakazhi'],
        language: 'Malayalam',
        genres: ['Classic'],
        pageCount: 240,
      });
    const bookId = bookRes.body.data.book.id;

    const privRevRes = await request(app)
      .post(`/api/v1/books/${bookId}/reviews`)
      .set('Authorization', `Bearer ${privateReviewer.token}`)
      .set('Origin', ORIGIN)
      .send({ rating: 5, text: 'Private reader thought.' });
    const privRevId = privRevRes.body.data.review.id;

    const pubRevRes = await request(app)
      .post(`/api/v1/books/${bookId}/reviews`)
      .set('Authorization', `Bearer ${publicReviewer.token}`)
      .set('Origin', ORIGIN)
      .send({ rating: 1, text: 'Spam promo text.' });
    const pubRevId = pubRevRes.body.data.review.id;

    // 1. Public profile visibility check
    const privateProfDenied = await request(app)
      .get(`/api/v1/users/${privateReviewer.user.id}/reviews`)
      .set('Authorization', `Bearer ${publicReviewer.token}`);
    expect(privateProfDenied.status).toBe(403);

    const privateProfOwner = await request(app)
      .get(`/api/v1/users/${privateReviewer.user.id}/reviews`)
      .set('Authorization', `Bearer ${privateReviewer.token}`);
    expect(privateProfOwner.status).toBe(200);
    expect(privateProfOwner.body.data.reviews.length).toBe(1);

    const publicProfView = await request(app).get(
      `/api/v1/users/${publicReviewer.user.id}/reviews`,
    );
    expect(publicProfView.status).toBe(200);
    expect(publicProfView.body.data.reviews.length).toBe(1);

    // 2. Report rules: self-report forbidden, duplicate forbidden, 3 reports auto-hide and update aggregate
    await request(app)
      .post(`/api/v1/reviews/${pubRevId}/report`)
      .set('Authorization', `Bearer ${publicReviewer.token}`)
      .set('Origin', ORIGIN)
      .send({ reason: 'spam' })
      .expect(400);

    await request(app)
      .post(`/api/v1/reviews/${pubRevId}/report`)
      .set('Authorization', `Bearer ${rater1.token}`)
      .set('Origin', ORIGIN)
      .send({ reason: 'spam' })
      .expect(201);

    await request(app)
      .post(`/api/v1/reviews/${pubRevId}/report`)
      .set('Authorization', `Bearer ${rater1.token}`)
      .set('Origin', ORIGIN)
      .send({ reason: 'spam' })
      .expect(409);

    await request(app)
      .post(`/api/v1/reviews/${pubRevId}/report`)
      .set('Authorization', `Bearer ${rater2.token}`)
      .set('Origin', ORIGIN)
      .send({ reason: 'spam' })
      .expect(201);

    const rep3 = await request(app)
      .post(`/api/v1/reviews/${pubRevId}/report`)
      .set('Authorization', `Bearer ${privateReviewer.token}`)
      .set('Origin', ORIGIN)
      .send({ reason: 'spam' });
    expect(rep3.status).toBe(201);
    expect(rep3.body.data.hidden).toBe(true);

    // Hidden review must no longer appear or contribute to Book.ratingStats
    const afterHide = await request(app).get(`/api/v1/books/${bookId}/reviews`);
    expect(afterHide.body.data.reviews.map((r) => r.id)).toEqual([privRevId]);
    expect(afterHide.body.data.ratingStats).toMatchObject({
      averageRating: 5,
      ratingsCount: 1,
    });

    // 3. Bidirectional UserBlock hides reviews in both directions & hides profile reviews
    await request(app)
      .post('/api/v1/blocks')
      .set('Authorization', `Bearer ${rater1.token}`)
      .set('Origin', ORIGIN)
      .send({ blockedUserId: privateReviewer.user.id })
      .expect(201);

    // Blocked user's review hidden from blocker (rater1)
    const rater1BookView = await request(app)
      .get(`/api/v1/books/${bookId}/reviews`)
      .set('Authorization', `Bearer ${rater1.token}`);
    expect(rater1BookView.body.data.reviews).toEqual([]);

    // Blocker also hidden from blocked user (privateReviewer): create review by rater1 and check privateReviewer's view
    await request(app)
      .post(`/api/v1/books/${bookId}/reviews`)
      .set('Authorization', `Bearer ${rater1.token}`)
      .set('Origin', ORIGIN)
      .send({ rating: 4 })
      .expect(201);

    const blockedUserBookView = await request(app)
      .get(`/api/v1/books/${bookId}/reviews`)
      .set('Authorization', `Bearer ${privateReviewer.token}`);
    expect(blockedUserBookView.body.data.reviews.map((r) => r.userId)).toEqual([
      privateReviewer.user.id,
    ]);

    // Blocked profile review request rejected even if target user is public
    await User.updateOne(
      { _id: privateReviewer.user.id },
      { $set: { 'preferences.privacy.profileVisibility': 'public' } },
    );
    const blockedProfileCheck = await request(app)
      .get(`/api/v1/users/${privateReviewer.user.id}/reviews`)
      .set('Authorization', `Bearer ${rater1.token}`);
    expect(blockedProfileCheck.status).toBe(403);
  });
});
