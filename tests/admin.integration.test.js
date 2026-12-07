import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { AdminAuditLog } from '../src/modules/admin/adminAuditLog.model.js';
import { NotificationCampaign } from '../src/modules/admin/notificationCampaign.model.js';
import { seedAuthorizedAdmin } from '../src/modules/admin/seedAdmin.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { Author } from '../src/modules/catalogue/author.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookEdition } from '../src/modules/catalogue/bookEdition.model.js';
import { Note } from '../src/modules/journal/note.model.js';
import { Notification } from '../src/modules/notifications/notification.model.js';
import { NotificationOutboxJob } from '../src/modules/notifications/notificationOutbox.model.js';
import { ReadingCycle } from '../src/modules/reading/readingCycle.model.js';
import { Review } from '../src/modules/reviews/review.model.js';
import { ReviewReport } from '../src/modules/reviews/reviewReport.model.js';
import { Shelf } from '../src/modules/shelves/shelf.model.js';
import { UserBook } from '../src/modules/shelves/userBook.model.js';
import { Post } from '../src/modules/social/post.model.js';
import { SocialReport } from '../src/modules/social/socialReport.model.js';
import { DEFAULT_TASK_TEMPLATES, TaskTemplate } from '../src/modules/tasks/taskTemplate.model.js';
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
    Shelf.deleteMany({}),
    ReadingCycle.deleteMany({}),
    Note.deleteMany({}),
    Review.deleteMany({}),
    ReviewReport.deleteMany({}),
    Post.deleteMany({}),
    SocialReport.deleteMany({}),
    TaskTemplate.deleteMany({}),
    Notification.deleteMany({}),
    NotificationOutboxJob.deleteMany({}),
    NotificationCampaign.deleteMany({}),
    AdminAuditLog.deleteMany({}),
  ]);
}

async function registerAndPublicize(suffix) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .set('Origin', ORIGIN)
    .send({
      email: `adm_${suffix}@example.com`,
      username: `adm_${suffix}`,
      password: 'Password123!',
    });
  const token = res.body.data.accessToken;
  await request(app)
    .patch('/api/v1/me/preferences')
    .set('Authorization', `Bearer ${token}`)
    .set('Origin', ORIGIN)
    .send({ privacy: { profileVisibility: 'public', showReadingActivity: true } });

  return { token, user: res.body.data.user };
}

describe('Step 24 Admin & moderation integration (real test MongoDB)', () => {
  beforeAll(async () => {
    await connectDatabase(testEnv.MONGODB_TEST_URI);
  });

  beforeEach(async () => {
    await cleanupCollections();
  });

  afterAll(async () => {
    await cleanupCollections();
    await disconnectDatabase();
  });

  it(
    'forbids regular users, enforces restrictions/suspensions, audits actions, and hides moderated reviews & posts everywhere',
    async () => {
    const reader1 = await registerAndPublicize('r1');
    const reader2 = await registerAndPublicize('r2');

    // Regular reader forbidden across admin endpoints
    const forbidMetrics = await request(app)
      .get('/api/v1/admin/metrics')
      .set('Authorization', `Bearer ${reader1.token}`);
    expect(forbidMetrics.status).toBe(403);
    expect(forbidMetrics.body.error.code).toBe('FORBIDDEN');

    const forbidModerate = await request(app)
      .post('/api/v1/admin/moderate')
      .set('Authorization', `Bearer ${reader1.token}`)
      .set('Origin', ORIGIN)
      .send({ targetType: 'review', targetId: reader2.user.id, action: 'hide' });
    expect(forbidModerate.status).toBe(403);

    // Seed authorized admin via privileged utility and sign in
    await seedAuthorizedAdmin({
      email: 'chief_admin@example.com',
      username: 'chief_admin',
      password: 'AdminPassword123!',
    });
    const loginAdmin = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ identifier: 'chief_admin@example.com', password: 'AdminPassword123!' });
    expect(loginAdmin.status).toBe(200);
    expect(loginAdmin.body.data.user.role).toBe('admin');
    const adminToken = loginAdmin.body.data.accessToken;

    // Reader 1 creates a book, posts a review and a community post; Reader 2 reports both
    const bookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', ORIGIN)
      .send({ title: 'Moderated Novel', authors: ['Writer A'], pageCount: 220 });
    expect(bookRes.status).toBe(201);
    const bookId = bookRes.body.data.book.id;

    const revRes = await request(app)
      .post(`/api/v1/books/${bookId}/reviews`)
      .set('Authorization', `Bearer ${reader1.token}`)
      .set('Origin', ORIGIN)
      .send({ rating: 5, text: 'Abusive spam review content' });
    expect(revRes.status).toBe(201);
    const reviewId = revRes.body.data.review.id;

    const postRes = await request(app)
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${reader1.token}`)
      .set('Origin', ORIGIN)
      .send({ text: 'Moderated community post text', audience: 'public' });
    expect(postRes.status).toBe(201);
    const postId = postRes.body.data.post.id;

    await request(app)
      .post(`/api/v1/reviews/${reviewId}/report`)
      .set('Authorization', `Bearer ${reader2.token}`)
      .set('Origin', ORIGIN)
      .send({ reason: 'spam' });
    await request(app)
      .post(`/api/v1/posts/${postId}/report`)
      .set('Authorization', `Bearer ${reader2.token}`)
      .set('Origin', ORIGIN)
      .send({ reason: 'harassment' });

    // Admin inspects reports queue and hides both review & post
    const reportsRes = await request(app)
      .get('/api/v1/admin/reports')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(reportsRes.status).toBe(200);
    expect(reportsRes.body.data.reports.length).toBeGreaterThanOrEqual(2);

    const modRev = await request(app)
      .post('/api/v1/admin/moderate')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', ORIGIN)
      .send({ targetType: 'review', targetId: reviewId, action: 'hide', reason: 'Spam confirmed' });
    expect(modRev.status).toBe(200);

    const modPost = await request(app)
      .post('/api/v1/admin/moderate')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', ORIGIN)
      .send({ targetType: 'post', targetId: postId, action: 'hide', reason: 'Harassment confirmed' });
    expect(modPost.status).toBe(200);

    // Moderated content is hidden everywhere and rating aggregate recomputed
    const bookReviews = await request(app).get(`/api/v1/books/${bookId}/reviews`);
    expect(bookReviews.status).toBe(200);
    expect(bookReviews.body.data.reviews).toHaveLength(0);
    expect(bookReviews.body.data.ratingStats.ratingsCount).toBe(0);

    const userReviews = await request(app).get(`/api/v1/users/${reader1.user.id}/reviews`);
    expect(userReviews.body.data.reviews).toHaveLength(0);

    const feedCheck = await request(app)
      .get('/api/v1/feed?scope=explore')
      .set('Authorization', `Bearer ${reader2.token}`);
    expect(feedCheck.body.data.posts.some((p) => p.id === postId)).toBe(false);

    const directPostCheck = await request(app)
      .get(`/api/v1/posts/${postId}`)
      .set('Authorization', `Bearer ${reader1.token}`);
    expect(directPostCheck.status).toBe(404);

    // User restriction blocks posting while suspension blocks login/access
    const restrictRes = await request(app)
      .patch(`/api/v1/admin/users/${reader1.user.id}/restriction`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', ORIGIN)
      .send({ status: 'restricted', reason: 'Cooldown' });
    expect(restrictRes.status).toBe(200);

    const blockedPost = await request(app)
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${reader1.token}`)
      .set('Origin', ORIGIN)
      .send({ text: 'Should fail while restricted', audience: 'public' });
    expect(blockedPost.status).toBe(403);
    expect(blockedPost.body.error.code).toBe('ACCOUNT_RESTRICTED');

    await request(app)
      .patch(`/api/v1/admin/users/${reader1.user.id}/restriction`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', ORIGIN)
      .send({ status: 'suspended', reason: 'Repeated violations' });

    const suspendedMe = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${reader1.token}`);
    expect(suspendedMe.status).toBe(403);
    expect(suspendedMe.body.error.code).toBe('ACCOUNT_SUSPENDED');

    // Audit log captured all privileged actions cleanly
    const auditRes = await request(app)
      .get('/api/v1/admin/audit-logs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(auditRes.status).toBe(200);
    const actions = auditRes.body.data.logs.map((l) => l.action);
    expect(actions).toContain('moderate_review_hide');
    expect(actions).toContain('moderate_post_hide');
    expect(actions).toContain('user_restriction_updated');
    expect(actions).toContain('seed_admin');
  },
  60000,
  );

  it(
    'runs non-destructive catalogue merge dry-run, migrates references transactionally, enforces typed rule updates, and requires campaign preview/approval before dispatch',
    async () => {
    const reader = await registerAndPublicize('m1');
    await seedAuthorizedAdmin({
      email: 'merge_admin@example.com',
      username: 'merge_admin',
      password: 'AdminPassword123!',
    });
    const loginAdmin = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ identifier: 'merge_admin@example.com', password: 'AdminPassword123!' });
    const adminToken = loginAdmin.body.data.accessToken;

    // Create source duplicate and target canonical book
    const srcBookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', ORIGIN)
      .send({ title: 'Duplicate Work Copy', authors: ['Author D'], pageCount: 180 });
    expect(srcBookRes.status).toBe(201);
    const tgtBookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', ORIGIN)
      .send({ title: 'Canonical Work Copy', authors: ['Author D'], pageCount: 180 });
    expect(tgtBookRes.status).toBe(201);

    const sourceBookId = srcBookRes.body.data.book.id;
    const targetBookId = tgtBookRes.body.data.book.id;

    // Attach UserBook, ReadingCycle, Note, and Review on BOTH books (testing dedup + migration)
    const ubSrc = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({ bookId: sourceBookId, status: 'reading' });
    const ubTgt = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({ bookId: targetBookId, status: 'reading' });

    const cycSrc = await request(app)
      .post('/api/v1/reading/cycles')
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({ userBookId: ubSrc.body.data.userBook.id, unit: 'page', total: 180 });

    const noteRes = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({
        userBookId: ubSrc.body.data.userBook.id,
        title: 'Note to keep',
        content: 'Kept across merge',
      });
    expect(noteRes.status).toBe(201);

    await request(app)
      .post(`/api/v1/books/${sourceBookId}/reviews`)
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', ORIGIN)
      .send({ rating: 4, text: 'Source review' });

    // Dry run must NOT modify DB
    const dryRes = await request(app)
      .post('/api/v1/admin/catalogue/merge')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', ORIGIN)
      .send({ sourceBookId, targetBookId, dryRun: true });
    expect(dryRes.status).toBe(200);
    expect(dryRes.body.data.dryRun).toBe(true);
    expect(dryRes.body.data.counts.userBookDuplicatesToMerge).toBe(1);
    expect(dryRes.body.data.counts.readingCycles).toBe(1);
    expect(dryRes.body.data.counts.notes).toBe(1);
    expect(dryRes.body.data.counts.reviews).toBe(1);

    const srcStillUnmerged = await Book.findById(sourceBookId);
    expect(srcStillUnmerged.mergedIntoBookId).toBeNull();

    // Execute real merge
    const mergeRes = await request(app)
      .post('/api/v1/admin/catalogue/merge')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', ORIGIN)
      .send({ sourceBookId, targetBookId, dryRun: false });
    expect(mergeRes.status).toBe(200);
    expect(mergeRes.body.data.merged).toBe(true);

    const migratedCycle = await ReadingCycle.findById(cycSrc.body.data.cycle.id);
    expect(String(migratedCycle.bookId)).toBe(targetBookId);
    expect(String(migratedCycle.userBookId)).toBe(ubTgt.body.data.userBook.id);

    const migratedReviews = await request(app).get(`/api/v1/books/${targetBookId}/reviews`);
    expect(migratedReviews.status).toBe(200);
    expect(migratedReviews.body.data.ratingStats.ratingsCount).toBe(1);

    const searchExcluded = await request(app).get('/api/v1/books/search?q=Duplicate%20Work&source=local');
    expect(searchExcluded.status).toBe(200);
    expect(searchExcluded.body.data.localItems).toHaveLength(0);

    // Typed rule management rejects unallowlisted / arbitrary code properties
    await TaskTemplate.insertMany(DEFAULT_TASK_TEMPLATES);
    const firstTask = await TaskTemplate.findOne({});
    const badTaskEdit = await request(app)
      .patch(`/api/v1/admin/tasks/${String(firstTask._id)}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', ORIGIN)
      .send({ evalScript: 'process.exit(1)' });
    expect(badTaskEdit.status).toBe(400);

    const goodTaskEdit = await request(app)
      .patch(`/api/v1/admin/tasks/${String(firstTask._id)}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', ORIGIN)
      .send({ rewardXp: 95 });
    expect(goodTaskEdit.status).toBe(200);
    expect(goodTaskEdit.body.data.task.rewardXp).toBe(95);

    // Campaign requires explicit approval before dispatch
    const campRes = await request(app)
      .post('/api/v1/admin/campaigns')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', ORIGIN)
      .send({
        title: 'Winter Readathon Notice',
        body: 'Join our community winter sprint!',
        category: 'system',
        targetAudience: { scope: 'all_active' },
      });
    expect(campRes.status).toBe(201);
    const campId = campRes.body.data.campaign.id;

    const unapprovedDispatch = await request(app)
      .post(`/api/v1/admin/campaigns/${campId}/dispatch`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', ORIGIN);
    expect(unapprovedDispatch.status).toBe(409);
    expect(unapprovedDispatch.body.error.code).toBe('APPROVAL_REQUIRED');

    const prevRes = await request(app)
      .post(`/api/v1/admin/campaigns/${campId}/preview`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', ORIGIN);
    expect(prevRes.body.data.campaign.estimatedRecipientsCount).toBeGreaterThanOrEqual(2);

    await request(app)
      .post(`/api/v1/admin/campaigns/${campId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', ORIGIN);

    const dispRes = await request(app)
      .post(`/api/v1/admin/campaigns/${campId}/dispatch`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Origin', ORIGIN);
    expect(dispRes.status).toBe(200);
    expect(dispRes.body.data.campaign.status).toBe('dispatched');

    const readerInbox = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${reader.token}`);
    expect(
      readerInbox.body.data.notifications.some((n) => n.title === 'Winter Readathon Notice'),
    ).toBe(true);
  },
  60000,
  );
});
