import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { createMailAdapter } from '../src/integrations/mail.adapter.js';
import { RefreshSession } from '../src/modules/auth/refreshSession.model.js';
import { User } from '../src/modules/users/user.model.js';

const testEnv = parseEnv({
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: 'http://localhost:5173',
  RATE_LIMIT_WINDOW_MS: '60000',
  RATE_LIMIT_MAX: '200',
  AUTH_RATE_LIMIT_MAX: '100',
  JWT_ACCESS_SECRET: 'test-suite-jwt-access-secret-key-32-chars',
});

const defaultApp = createApp({ envConfig: testEnv });

describe('Step 02 authentication & access integration (real test MongoDB)', () => {
  beforeAll(async () => {
    await connectDatabase(testEnv.activeMongoUri);
  });

  beforeEach(async () => {
    await Promise.all([User.deleteMany({}), RefreshSession.deleteMany({})]);
  });

  afterAll(async () => {
    await Promise.all([User.deleteMany({}), RefreshSession.deleteMany({})]);
    await disconnectDatabase();
  });

  it('registers a user, blocks public admin role, enforces uniqueness, and blocks unconfigured mail', async () => {
    const adminAttempt = await request(defaultApp).post('/api/v1/auth/register').send({
      email: 'admin@example.com',
      username: 'try_admin',
      password: 'Password123!',
      role: 'admin',
    });
    expect(adminAttempt.status).toBe(400);
    expect(adminAttempt.body.error.code).toBe('VALIDATION_ERROR');

    const res = await request(defaultApp).post('/api/v1/auth/register').send({
      email: 'ReaderOne@Example.com',
      username: 'Reader_One',
      password: 'Password123!',
    });

    expect(res.status).toBe(201);
    expect(res.body.data.user.email).toBe('readerone@example.com');
    expect(res.body.data.user.username).toBe('Reader_One');
    expect(res.body.data.user.role).toBe('user');
    expect(res.body.data.user.passwordHash).toBeUndefined();
    expect(res.body.data.accessToken).toBeTruthy();
    expect(res.body.data.mailDelivery).toEqual(
      expect.objectContaining({
        delivered: false,
        blocked: true,
        code: 'MAIL_NOT_CONFIGURED',
      }),
    );

    const setCookieHeader = res.headers['set-cookie']?.[0] || '';
    expect(setCookieHeader).toContain('readora_refresh=');
    expect(setCookieHeader).toContain('HttpOnly');

    const duplicateEmail = await request(defaultApp).post('/api/v1/auth/register').send({
      email: 'readerone@example.com',
      username: 'AnotherName',
      password: 'Password123!',
    });
    expect(duplicateEmail.status).toBe(409);
    expect(duplicateEmail.body.error.code).toBe('ACCOUNT_EXISTS');

    const duplicateUsername = await request(defaultApp).post('/api/v1/auth/register').send({
      email: 'other@example.com',
      username: 'reader_one',
      password: 'Password123!',
    });
    expect(duplicateUsername.status).toBe(409);
    expect(duplicateUsername.body.error.code).toBe('ACCOUNT_EXISTS');
  });

  it('logs in via email or username, protects /me, and isolates two users resources', async () => {
    const regA = await request(defaultApp).post('/api/v1/auth/register').send({
      email: 'alice@example.com',
      username: 'alice_reads',
      password: 'Password123!',
    });
    const regB = await request(defaultApp).post('/api/v1/auth/register').send({
      email: 'bob@example.com',
      username: 'bob_reads',
      password: 'Password123!',
    });

    await request(defaultApp).get('/api/v1/me').expect(401);

    const loginB = await request(defaultApp).post('/api/v1/auth/login').send({
      identifier: 'BOB_READS',
      password: 'Password123!',
    });
    expect(loginB.status).toBe(200);
    expect(loginB.body.data.user.passwordHash).toBeUndefined();

    const meA = await request(defaultApp)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${regA.body.data.accessToken}`);
    expect(meA.status).toBe(200);
    expect(meA.body.data.user.email).toBe('alice@example.com');
    expect(meA.body.data.user.passwordHash).toBeUndefined();

    const sessionsB = await request(defaultApp)
      .get('/api/v1/me/sessions')
      .set('Authorization', `Bearer ${regB.body.data.accessToken}`);
    expect(sessionsB.status).toBe(200);
    // Register + Login created 2 active refresh sessions for Bob (and none of Alice's)
    expect(sessionsB.body.data.sessions).toHaveLength(2);
    const bobSessionId = sessionsB.body.data.sessions[0].id;

    // Alice cannot revoke Bob's session
    const crossUserAttempt = await request(defaultApp)
      .delete(`/api/v1/me/sessions/${bobSessionId}`)
      .set('Authorization', `Bearer ${regA.body.data.accessToken}`);
    expect(crossUserAttempt.status).toBe(403);
    expect(crossUserAttempt.body.error.code).toBe('FORBIDDEN');

    // Bob's session remains active, and Bob can revoke his own session
    const bobSessionInDb = await RefreshSession.findById(bobSessionId);
    expect(bobSessionInDb.revokedAt).toBeNull();

    const bobRevokeOwn = await request(defaultApp)
      .delete(`/api/v1/me/sessions/${bobSessionId}`)
      .set('Authorization', `Bearer ${regB.body.data.accessToken}`);
    expect(bobRevokeOwn.status).toBe(200);
    expect(bobRevokeOwn.body.data.revoked).toBe(true);

    // Role enforcement: regular user forbidden on admin route, admin allowed
    await request(defaultApp)
      .get('/api/v1/admin/status')
      .set('Authorization', `Bearer ${regA.body.data.accessToken}`)
      .expect(403);

    await User.updateOne({ email: 'alice@example.com' }, { $set: { role: 'admin' } });
    const adminCheck = await request(defaultApp)
      .get('/api/v1/admin/status')
      .set('Authorization', `Bearer ${regA.body.data.accessToken}`);
    expect(adminCheck.status).toBe(200);
    expect(adminCheck.body.data.role).toBe('admin');
  });

  it('rotates refresh tokens, detects replay attacks, rejects expired sessions, and handles logout', async () => {
    const agent = request.agent(defaultApp);
    const reg = await agent.post('/api/v1/auth/register').send({
      email: 'rotate@example.com',
      username: 'rotate_user',
      password: 'Password123!',
    });
    const firstCookie = reg.headers['set-cookie'][0].split(';')[0];

    // Untrusted origin on refresh rejected
    await request(defaultApp)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'https://evil.example.com')
      .set('Cookie', firstCookie)
      .expect(403);

    // Valid rotation
    const refreshed = await agent
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:5173');
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.data.accessToken).toBeTruthy();
    const secondCookie = refreshed.headers['set-cookie'][0].split(';')[0];
    expect(secondCookie).not.toBe(firstCookie);

    // Replay first (already rotated) cookie -> revokes entire family
    const replay = await request(defaultApp)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', firstCookie);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    // Second cookie in the same family is now also revoked
    const afterReplay = await request(defaultApp)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', secondCookie);
    expect(afterReplay.status).toBe(401);
    expect(afterReplay.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    // Expired refresh session rejected
    const loginRes = await agent.post('/api/v1/auth/login').send({
      identifier: 'rotate@example.com',
      password: 'Password123!',
    });
    expect(loginRes.status).toBe(200);
    await RefreshSession.updateMany(
      { revokedAt: null },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    const expiredRefresh = await agent
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:5173');
    expect(expiredRefresh.status).toBe(401);
    expect(expiredRefresh.body.error.code).toBe('REFRESH_TOKEN_EXPIRED');

    // Fresh login + logout revokes session
    await agent.post('/api/v1/auth/login').send({
      identifier: 'rotate@example.com',
      password: 'Password123!',
    });
    await agent.post('/api/v1/auth/logout').set('Origin', 'http://localhost:5173').expect(200);
    await agent.post('/api/v1/auth/refresh').set('Origin', 'http://localhost:5173').expect(401);
  });

  it('verifies email and resets password with expiring hashed tokens and revokes sessions', async () => {
    const sentMessages = [];
    const testMailAdapter = createMailAdapter({
      envConfig: testEnv,
      customTransport: {
        async send(message) {
          sentMessages.push(message);
          return { delivered: true, blocked: false, code: 'SENT_TEST' };
        },
      },
    });
    const appWithMail = createApp({ envConfig: testEnv, mailAdapter: testMailAdapter });

    const reg = await request(appWithMail).post('/api/v1/auth/register').send({
      email: 'verify@example.com',
      username: 'verify_user',
      password: 'Password123!',
    });
    expect(reg.status).toBe(201);
    expect(sentMessages).toHaveLength(1);

    const verifyTokenMatch = sentMessages[0].text.match(/token=([a-f0-9]+)/i);
    expect(verifyTokenMatch).toBeTruthy();
    const verifyToken = decodeURIComponent(verifyTokenMatch[1]);

    const verifyRes = await request(appWithMail)
      .post('/api/v1/auth/verify-email')
      .send({ token: verifyToken });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.verified).toBe(true);
    expect(verifyRes.body.data.user.isEmailVerified).toBe(true);

    // Reusing verification token fails
    await request(appWithMail)
      .post('/api/v1/auth/verify-email')
      .send({ token: verifyToken })
      .expect(400);

    // Forgot password -> reset password
    const refreshCookie = reg.headers['set-cookie'][0].split(';')[0];
    await request(appWithMail)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'verify@example.com' })
      .expect(200);
    expect(sentMessages).toHaveLength(2);

    const resetTokenMatch = sentMessages[1].text.match(/token=([a-f0-9]+)/i);
    const resetToken = decodeURIComponent(resetTokenMatch[1]);

    await request(appWithMail)
      .post('/api/v1/auth/reset-password')
      .send({ token: resetToken, password: 'NewPassword456!' })
      .expect(200);

    // Prior refresh session is revoked after password reset
    await request(appWithMail)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', refreshCookie)
      .expect(401);

    // Old password rejected, new password succeeds
    await request(appWithMail)
      .post('/api/v1/auth/login')
      .send({ identifier: 'verify@example.com', password: 'Password123!' })
      .expect(401);

    await request(appWithMail)
      .post('/api/v1/auth/login')
      .send({ identifier: 'verify@example.com', password: 'NewPassword456!' })
      .expect(200);
  });

  it('rate limits sensitive auth endpoints and configures secure cookies in production env', async () => {
    const strictApp = createApp({
      envConfig: parseEnv({
        ...process.env,
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        RATE_LIMIT_WINDOW_MS: '60000',
        RATE_LIMIT_MAX: '50',
        AUTH_RATE_LIMIT_MAX: '2',
      }),
    });

    await request(strictApp)
      .post('/api/v1/auth/login')
      .send({ identifier: 'x', password: 'Password123!' })
      .expect(401);
    await request(strictApp)
      .post('/api/v1/auth/login')
      .send({ identifier: 'x', password: 'Password123!' })
      .expect(401);
    const limited = await request(strictApp)
      .post('/api/v1/auth/login')
      .send({ identifier: 'x', password: 'Password123!' });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');

    const prodParsed = parseEnv({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'production-only-32-character-minimum-secret-value',
      CORS_ORIGINS: 'https://readora.example.com',
    });
    expect(prodParsed.cookieSecure).toBe(true);
  });
});
