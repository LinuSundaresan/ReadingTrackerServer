import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { Author } from '../src/modules/catalogue/author.model.js';
import { Book } from '../src/modules/catalogue/book.model.js';
import { BookClub } from '../src/modules/clubs/bookClub.model.js';
import { ClubMember } from '../src/modules/clubs/clubMember.model.js';
import { ReadingGoal } from '../src/modules/goals/goal.model.js';
import { Note } from '../src/modules/journal/note.model.js';
import { NotificationDevice } from '../src/modules/notifications/notificationDevice.model.js';
import { LibraryItem } from '../src/modules/physicalLibrary/libraryItem.model.js';
import { ReadingSession } from '../src/modules/reading/readingSession.model.js';
import { Shelf } from '../src/modules/shelves/shelf.model.js';
import { UserBook } from '../src/modules/shelves/userBook.model.js';
import { Post } from '../src/modules/social/post.model.js';
import { PostComment } from '../src/modules/social/postComment.model.js';
import { User } from '../src/modules/users/user.model.js';
import { VirtualLibrary } from '../src/modules/virtualLibrary/virtualLibrary.model.js';

const testEnv = parseEnv({
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: 'http://localhost:5173',
  RATE_LIMIT_WINDOW_MS: '60000',
  RATE_LIMIT_MAX: '400',
  AUTH_RATE_LIMIT_MAX: '200',
  JWT_ACCESS_SECRET: 'step27-security-audit-secret-key-32-chars',
});

const app = createApp({ envConfig: testEnv });

async function registerReader(suffix) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({
      email: `sec_${suffix}@example.com`,
      username: `sec_${suffix}`,
      password: 'Password123!',
    });
  expect(res.status).toBe(201);
  return {
    user: res.body.data.user,
    token: res.body.data.accessToken,
    cookie: res.headers['set-cookie'],
  };
}

describe('Step 27 Security, Privacy, Account Lifecycle & Hardening Audit', () => {
  beforeAll(async () => {
    await connectDatabase(testEnv.activeMongoUri);
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      RefreshSession.deleteMany({}),
      Author.deleteMany({}),
      Book.deleteMany({}),
      UserBook.deleteMany({}),
      Shelf.deleteMany({}),
      Note.deleteMany({}),
      ReadingGoal.deleteMany({}),
      Post.deleteMany({}),
      PostComment.deleteMany({}),
      BookClub.deleteMany({}),
      ClubMember.deleteMany({}),
      LibraryItem.deleteMany({}),
      VirtualLibrary.deleteMany({}),
      ReadingSession.deleteMany({}),
      NotificationDevice.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await Promise.all([
      User.deleteMany({}),
      RefreshSession.deleteMany({}),
      Author.deleteMany({}),
      Book.deleteMany({}),
      UserBook.deleteMany({}),
      Shelf.deleteMany({}),
      Note.deleteMany({}),
      ReadingGoal.deleteMany({}),
      Post.deleteMany({}),
      PostComment.deleteMany({}),
      BookClub.deleteMany({}),
      ClubMember.deleteMany({}),
      LibraryItem.deleteMany({}),
      VirtualLibrary.deleteMany({}),
      ReadingSession.deleteMany({}),
      NotificationDevice.deleteMany({}),
    ]);
    await disconnectDatabase();
  });

  it('enforces Helmet security headers, CORS/CSRF untrusted origin blocking, auth expiry, pagination caps, and upload URL hardening', async () => {
    const reader = await registerReader('headers');

    const health = await request(app).get('/api/v1/health');
    expect(health.status).toBe(200);
    expect(health.headers['x-powered-by']).toBeUndefined();
    expect(health.headers['x-content-type-options']).toBe('nosniff');
    expect(health.headers['content-security-policy']).toContain("default-src 'self'");
    expect(health.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(health.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');

    // Untrusted browser Referer/Origin blocked across mutating endpoints (CSRF + CORS protection)
    const csrfTargets = [
      ['post', '/api/v1/goals', { period: 'daily', metric: 'minutes', targetValue: 30 }],
      ['post', '/api/v1/notes', { content: 'My private reflection' }],
      ['patch', '/api/v1/me/preferences', { timezone: 'UTC' }],
      ['post', '/api/v1/libraries', { name: 'Attic Study' }],
      ['post', '/api/v1/auth/login', { identifier: 'x', password: 'y' }],
    ];

    const corsBlocked = await request(app)
      .post('/api/v1/goals')
      .set('Authorization', `Bearer ${reader.token}`)
      .set('Origin', 'https://attacker.invalid')
      .send({ period: 'daily', metric: 'minutes', targetValue: 30 });
    expect(corsBlocked.status).toBe(403);
    expect(corsBlocked.body.error.code).toBe('CORS_ORIGIN_DENIED');

    for (const [method, path, payload] of csrfTargets) {
      const blocked = await request(app)[method](path)
        .set('Authorization', `Bearer ${reader.token}`)
        .set('Referer', 'https://attacker.invalid/phish.html')
        .send(payload);
      expect(blocked.status).toBe(403);
      expect(blocked.body.error.code).toBe('CSRF_ORIGIN_DENIED');
    }

    // Expired & tampered JWT tokens are rejected
    const expiredToken = jwt.sign(
      { sub: reader.user.id, role: 'user' },
      testEnv.jwtAccessSecret,
      { expiresIn: '-10s' },
    );
    const expiredRes = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.error.code).toBe('ACCESS_TOKEN_EXPIRED');

    const tamperedRes = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${reader.token.slice(0, -4)}zzzz`);
    expect(tamperedRes.status).toBe(401);
    expect(tamperedRes.body.error.code).toBe('INVALID_ACCESS_TOKEN');

    // Pagination caps reject unbounded requests
    const badLimit = await request(app)
      .get('/api/v1/books/search?q=test&limit=999')
      .set('Authorization', `Bearer ${reader.token}`);
    expect(badLimit.status).toBe(400);
    expect(badLimit.body.error.code).toBe('VALIDATION_ERROR');

    // Upload / attachment protocol XSS & size abuse rejected
    const xssAttachment = await request(app)
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${reader.token}`)
      .send({
        text: 'Checking attachment safety',
        attachments: [{ url: 'javascript:alert(1)', mimeType: 'image/png', sizeBytes: 120 }],
      });
    expect(xssAttachment.status).toBe(400);

    const oversizedAttachment = await request(app)
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${reader.token}`)
      .send({
        text: 'Checking oversized upload metadata',
        attachments: [
          {
            url: 'https://cdn.example.com/big.png',
            mimeType: 'image/png',
            sizeBytes: 5 * 1024 * 1024,
          },
        ],
      });
    expect(oversizedAttachment.status).toBe(400);

    // Rate limiter returns standardized 429
    const tightEnv = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      CORS_ORIGINS: 'http://localhost:5173',
      RATE_LIMIT_WINDOW_MS: '60000',
      RATE_LIMIT_MAX: '2',
      AUTH_RATE_LIMIT_MAX: '2',
      JWT_ACCESS_SECRET: 'step27-rate-limit-secret-key-32-chars!',
    });
    const tightApp = createApp({ envConfig: tightEnv });
    expect((await request(tightApp).get('/api/v1/health')).status).toBe(200);
    expect((await request(tightApp).get('/api/v1/health')).status).toBe(200);
    const limited = await request(tightApp).get('/api/v1/health');
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });

  it('enforces cross-user privacy isolation across feeds, libraries, clubs, notes, and stats', async () => {
    const alice = await registerReader('alice_priv');
    const bob = await registerReader('bob_priv');

    // Seed Book & UserBook + private note for Alice
    const bookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ title: 'Private Room Book', authors: ['Author One'] });
    expect(bookRes.status).toBe(201);
    const bookId = bookRes.body.data.book.id;

    const aliceUserBookRes = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ bookId, status: 'reading' });
    expect(aliceUserBookRes.status).toBe(201);
    const aliceUserBookId = aliceUserBookRes.body.data.userBook.id;

    const noteRes = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        userBookId: aliceUserBookId,
        title: 'Secret Draft',
        content: 'Private journal thought for Alice only.',
      });
    expect(noteRes.status).toBe(201);
    const noteId = noteRes.body.data.note.id;

    const bobReadNote = await request(app)
      .get(`/api/v1/notes/${noteId}`)
      .set('Authorization', `Bearer ${bob.token}`);
    expect([403, 404]).toContain(bobReadNote.status);

    const bobListNotes = await request(app)
      .get('/api/v1/notes')
      .set('Authorization', `Bearer ${bob.token}`);
    expect(bobListNotes.status).toBe(200);
    expect(bobListNotes.body.data.notes).toHaveLength(0);

    // Seed private feed post for Alice (followers / private audience)
    const privPostRes = await request(app)
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ text: 'Followers-only reflection', audience: 'followers' });
    expect(privPostRes.status).toBe(201);

    const bobFeed = await request(app)
      .get('/api/v1/feed')
      .set('Authorization', `Bearer ${bob.token}`);
    expect(bobFeed.status).toBe(200);
    const leaked = (bobFeed.body.data.posts || []).filter(
      (p) => p.text === 'Followers-only reflection',
    );
    expect(leaked).toHaveLength(0);

    // Seed private physical library item & private virtual library for Alice
    const editionsRes = await request(app)
      .get(`/api/v1/books/${bookId}/editions`)
      .set('Authorization', `Bearer ${alice.token}`);
    expect(editionsRes.status).toBe(200);
    const editionId = editionsRes.body.data.editions[0].id;

    const libItemRes = await request(app)
      .post('/api/v1/library/items')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ editionId, physicalLocation: 'Hidden Shelf' });
    expect(libItemRes.status).toBe(201);

    const bobItemAccess = await request(app)
      .get(`/api/v1/library/items/${libItemRes.body.data.item.id}`)
      .set('Authorization', `Bearer ${bob.token}`);
    expect([403, 404]).toContain(bobItemAccess.status);

    const aliceVlib = await request(app)
      .get('/api/v1/virtual-library')
      .set('Authorization', `Bearer ${alice.token}`);
    expect(aliceVlib.status).toBe(200);
    const aliceLibraryId = aliceVlib.body.data.library.id;

    const bobVlibAccess = await request(app)
      .get(`/api/v1/virtual-library/${aliceLibraryId}`)
      .set('Authorization', `Bearer ${bob.token}`);
    expect([403, 404]).toContain(bobVlibAccess.status);

    // Public social library view blocked when profileVisibility is private (default)
    const bobPublicLib = await request(app)
      .get(`/api/v1/users/${alice.user.id}/library`)
      .set('Authorization', `Bearer ${bob.token}`);
    expect(bobPublicLib.status).toBe(403);

    // Private club isolation
    const clubRes = await request(app)
      .post('/api/v1/clubs')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ name: 'Private Midnight Club', visibility: 'private' });
    expect(clubRes.status).toBe(201);
    const clubId = clubRes.body.data.club.id;

    const bobClubAccess = await request(app)
      .get(`/api/v1/clubs/${clubId}/discussions`)
      .set('Authorization', `Bearer ${bob.token}`);
    expect(bobClubAccess.status).toBe(403);

    // Reading stats strictly isolated to req.user
    await request(app)
      .post('/api/v1/reading/sessions/manual')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        bookId,
        durationSeconds: 1800,
        startPage: 0,
        endPage: 30,
      });

    const bobStats = await request(app)
      .get('/api/v1/stats/overview')
      .set('Authorization', `Bearer ${bob.token}`);
    expect(bobStats.status).toBe(200);
    expect(bobStats.body.data.totalActiveSeconds ?? 0).toBe(0);
  });

  it('exports account data safely, revokes all sessions & devices, and deletes/anonymizes account', async () => {
    const alice = await registerReader('lifecycle');
    const bob = await registerReader('bystander');

    // Create personal records + registered notification device + public post + comment
    const bookRes = await request(app)
      .post('/api/v1/books')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ title: 'Export Lifecycle Book', authors: ['Export Author'] });
    expect(bookRes.status).toBe(201);

    const aliceUserBookRes = await request(app)
      .post('/api/v1/me/books')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ bookId: bookRes.body.data.book.id, status: 'reading' });
    expect(aliceUserBookRes.status).toBe(201);

    const noteCreateRes = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        userBookId: aliceUserBookRes.body.data.userBook.id,
        title: 'Exported Reflection',
        content: 'Keep this in my export.',
      });
    expect(noteCreateRes.status).toBe(201);

    await request(app)
      .patch('/api/v1/me/preferences')
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ privacy: { profileVisibility: 'public' } });

    const deviceRes = await request(app)
      .post('/api/v1/devices')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        token: 'push_token_secret_1234567890_abcdef',
        platform: 'web',
        provider: 'webpush',
        label: 'Laptop Browser',
      });
    expect(deviceRes.status).toBe(201);

    const bobPost = await request(app)
      .post('/api/v1/posts')
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ text: 'Community discussion thread', audience: 'public' });
    expect(bobPost.status).toBe(201);
    const bobPostId = bobPost.body.data.post.id;

    const aliceComment = await request(app)
      .post(`/api/v1/posts/${bobPostId}/comments`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ text: 'Alice commented here' });
    expect(aliceComment.status).toBe(201);

    // 1. Account Export (GET /api/v1/me/export)
    const exportRes = await request(app)
      .get('/api/v1/me/export')
      .set('Authorization', `Bearer ${alice.token}`);
    expect(exportRes.status).toBe(200);
    const bundle = exportRes.body.data;
    expect(bundle.exportVersion).toBe('1.0');
    expect(bundle.retentionPolicy.immediateDeletion.length).toBeGreaterThan(0);
    expect(bundle.account.email).toBe(alice.user.email);
    expect(bundle.account.passwordHash).toBeUndefined();
    expect(bundle.collections.notes).toHaveLength(1);
    expect(bundle.collections.devices).toHaveLength(1);
    expect(bundle.collections.devices[0].token).toBeUndefined();
    expect(bundle.collections.devices[0].tokenPreview).toContain('...');
    expect(bundle.collections.sessions[0].tokenHash).toBeUndefined();

    // 2. Revoke All Sessions & Devices (POST /api/v1/me/sessions/revoke-all)
    const revokeAllRes = await request(app)
      .post('/api/v1/me/sessions/revoke-all')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({});
    expect(revokeAllRes.status).toBe(200);
    expect(revokeAllRes.body.data.revokedSessionsCount).toBeGreaterThanOrEqual(1);
    expect(revokeAllRes.body.data.removedDevicesCount).toBe(1);

    const refreshAfterRevoke = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', alice.cookie);
    expect(refreshAfterRevoke.status).toBe(401);

    // Sign back in cleanly
    const reloginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: alice.user.email, password: 'Password123!' });
    expect(reloginRes.status).toBe(200);
    const freshToken = reloginRes.body.data.accessToken;

    // 3. Account Deletion Validation & Execution (DELETE /api/v1/me)
    const badConfirm = await request(app)
      .delete('/api/v1/me')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({ password: 'Password123!', confirmText: 'NOPE' });
    expect(badConfirm.status).toBe(400);

    const badPassword = await request(app)
      .delete('/api/v1/me')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({ password: 'WrongPassword!', confirmText: 'DELETE' });
    expect(badPassword.status).toBe(401);

    const deleteRes = await request(app)
      .delete('/api/v1/me')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({ password: 'Password123!', confirmText: 'DELETE' });
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.data.deleted).toBe(true);
    expect(deleteRes.body.data.anonymized).toBe(true);

    // Private notes wiped, comments anonymized, user doc anonymized, tokens rejected
    expect(await Note.countDocuments({ userId: alice.user.id })).toBe(0);
    expect(await NotificationDevice.countDocuments({ userId: alice.user.id })).toBe(0);
    expect(
      await RefreshSession.countDocuments({ userId: alice.user.id, revokedAt: null }),
    ).toBe(0);

    const scrubbedComment = await PostComment.findById(aliceComment.body.data.comment.id);
    expect(scrubbedComment.text).toBe('[Deleted account comment]');
    expect(scrubbedComment.moderationStatus).toBe('deleted');

    const tombstoneUser = await User.findById(alice.user.id);
    expect(tombstoneUser.username).toBe('Deleted Reader');
    expect(tombstoneUser.email).toBe(`deleted+${alice.user.id}@deleted.readora.invalid`);
    expect(tombstoneUser.deletedAt).toBeTruthy();

    const oldTokenCheck = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${freshToken}`);
    expect(oldTokenCheck.status).toBe(401);

    const loginAfterDelete = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: alice.user.email, password: 'Password123!' });
    expect(loginAfterDelete.status).toBe(401);
  });
});
